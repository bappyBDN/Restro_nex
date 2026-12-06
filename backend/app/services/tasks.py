"""Closed-loop service task engine (TDD §3.5): assign → acknowledge → complete; timeout → reassign → escalate."""
import uuid
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.utils import now_utc
from app.services import alerts
from app.models import (
    Branch, DiningTable, OrderItem, Role, ServiceTask, ServiceTaskItem, StaffArea, StaffUser, TableSession, TaskEvent,
)

OPEN_STATES = ("ASSIGNED", "REASSIGNED", "ACKNOWLEDGED", "ESCALATED", "OPEN")
DEDUPE_WINDOW = timedelta(minutes=2)


def _waiters(db: Session, tenant_id: uuid.UUID, branch_id: uuid.UUID) -> list[StaffUser]:
    return db.scalars(
        select(StaffUser).join(Role, Role.id == StaffUser.role_id)
        .where(StaffUser.tenant_id == tenant_id, StaffUser.is_active.is_(True), Role.key == "waiter",
               (StaffUser.branch_id == branch_id) | (StaffUser.branch_id.is_(None)))
        .order_by(StaffUser.full_name)
    ).all()


def _load(db: Session, user_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).select_from(ServiceTask).where(
        ServiceTask.assignee_id == user_id, ServiceTask.state.in_(("ASSIGNED", "REASSIGNED", "ACKNOWLEDGED")))) or 0


def pick_waiter(db: Session, tenant_id, branch_id, table_id, exclude: uuid.UUID | None = None) -> StaffUser | None:
    """Section waiter first, else least-loaded on-shift waiter."""
    waiters = [w for w in _waiters(db, tenant_id, branch_id) if w.id != exclude]
    if not waiters:
        return None
    if table_id:
        table = db.get(DiningTable, table_id)
        if table and table.area_id:
            section = set(db.scalars(select(StaffArea.user_id).where(StaffArea.area_id == table.area_id)).all())
            in_section = [w for w in waiters if w.id in section]
            if in_section:
                waiters = in_section
    return min(waiters, key=lambda w: _load(db, w.id))


def _event(db: Session, task: ServiceTask, kind: str, actor_id=None, assignee_id=None, note=None):
    db.add(TaskEvent(tenant_id=task.tenant_id, task_id=task.id, event_type=kind, actor_id=actor_id,
                     assignee_id=assignee_id, note=note))


def create_task(db: Session, *, tenant_id, branch: Branch, type_: str, table_session: TableSession | None = None,
                table_id=None, order_id=None, item_ids: list[uuid.UUID] | None = None, note: str | None = None,
                actor_id=None) -> ServiceTask:
    table_id = table_id or (table_session.table_id if table_session else None)
    now = now_utc()
    # RUN_FOOD groups ready items of the same order; guest requests de-duplicate within 2 minutes (FR-026)
    q = select(ServiceTask).where(ServiceTask.tenant_id == tenant_id, ServiceTask.type == type_,
                                  ServiceTask.state.in_(("ASSIGNED", "REASSIGNED", "ESCALATED", "OPEN")))
    if type_ == "RUN_FOOD" and order_id:
        existing = db.scalars(q.where(ServiceTask.order_id == order_id)).first()
    elif table_session:
        existing = db.scalars(q.where(ServiceTask.table_session_id == table_session.id,
                                      ServiceTask.created_at > now - DEDUPE_WINDOW)).first()
    else:
        existing = None
    if existing:
        if type_ == "RUN_FOOD":
            for iid in item_ids or []:
                if not db.get(ServiceTaskItem, (existing.id, iid)):
                    db.add(ServiceTaskItem(task_id=existing.id, order_item_id=iid))
        else:
            existing.repeat_count += 1
            _event(db, existing, "REPEATED", actor_id, note=f"Guest asked again (×{existing.repeat_count})")
            alerts.task_alert(db, existing, branch, repeat=True)  # asking again re-alerts staff
        return existing

    waiter = pick_waiter(db, tenant_id, branch.id, table_id)
    task = ServiceTask(
        tenant_id=tenant_id, branch_id=branch.id, table_session_id=table_session.id if table_session else None,
        table_id=table_id, order_id=order_id, type=type_, note=note,
        state="ASSIGNED" if waiter else "OPEN", assignee_id=waiter.id if waiter else None,
        ack_deadline_at=now + timedelta(seconds=branch.task_ack_seconds),
    )
    db.add(task)
    db.flush()
    for iid in item_ids or []:
        db.add(ServiceTaskItem(task_id=task.id, order_item_id=iid))
    _event(db, task, "CREATED", actor_id, waiter.id if waiter else None, note)
    if waiter:
        _event(db, task, "ASSIGNED", None, waiter.id)
    alerts.task_alert(db, task, branch)
    return task


def acknowledge(db: Session, task: ServiceTask, user: StaffUser) -> None:
    if task.state in ("COMPLETED", "CANCELLED"):
        return
    task.state = "ACKNOWLEDGED"
    task.acknowledged_at = now_utc()
    if task.assignee_id != user.id:
        task.assignee_id = user.id
    task.version += 1
    _event(db, task, "ACKNOWLEDGED", user.id, user.id)


def complete(db: Session, task: ServiceTask, user: StaffUser) -> None:
    if task.state in ("COMPLETED", "CANCELLED"):
        return  # duplicate completion is idempotent
    now = now_utc()
    task.state = "COMPLETED"
    task.completed_at = now
    task.acknowledged_at = task.acknowledged_at or now
    task.assignee_id = task.assignee_id or user.id
    task.version += 1
    _event(db, task, "COMPLETED", user.id, task.assignee_id)


def reassign(db: Session, task: ServiceTask, to_user: StaffUser | None, actor_id=None, note="Manual reassignment") -> None:
    branch = db.get(Branch, task.branch_id)
    target = to_user or pick_waiter(db, task.tenant_id, task.branch_id, task.table_id, exclude=task.assignee_id)
    task.assignee_id = target.id if target else None
    task.state = "REASSIGNED" if target else "OPEN"
    task.ack_deadline_at = now_utc() + timedelta(seconds=branch.task_ack_seconds)
    task.version += 1
    _event(db, task, "REASSIGNED", actor_id, task.assignee_id, note)
    alerts.task_alert(db, task, branch, reassigned=True)  # ring the new waiter


def escalate_overdue(db: Session) -> int:
    """Stored-timer scheduler: survives restarts because deadlines are rows, not memory."""
    now = now_utc()
    due = db.scalars(select(ServiceTask).where(ServiceTask.state.in_(("ASSIGNED", "REASSIGNED", "OPEN")),
                                               ServiceTask.ack_deadline_at < now).limit(200)).all()
    for t in due:
        if t.attempts < 1:
            t.attempts += 1
            reassign(db, t, None, note="Not acknowledged in time — reassigned automatically")
        else:
            t.state = "ESCALATED"
            t.escalated_at = now
            t.ack_deadline_at = None
            _event(db, t, "ESCALATED", note="Escalated to manager")
    return len(due)


def items_of(db: Session, task_id) -> list[OrderItem]:
    return db.scalars(select(OrderItem).join(ServiceTaskItem, ServiceTaskItem.order_item_id == OrderItem.id)
                      .where(ServiceTaskItem.task_id == task_id)).all()
