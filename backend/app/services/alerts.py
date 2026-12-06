"""Staff alerts: which guest request belongs to which manager switch, and the events pushed in real time."""
from sqlalchemy.orm import Session

from app.core import realtime
from app.models import Branch, DiningTable, Order, ServiceTask, StaffUser

# guest request type → manager switch (Settings › Alerts & sounds)
CATEGORY = {
    "CALL_WAITER": "waiter", "TAKE_ORDER": "waiter", "WATER": "waiter",
    "CLEAN_TABLE": "cleaning",
    "BILL_REQUEST": "billing",
}
PREF_COLUMNS = {"waiter": "alert_waiter", "cleaning": "alert_cleaning", "billing": "alert_billing", "kitchen": "alert_kitchen"}


def prefs(branch: Branch) -> dict:
    return {k: bool(getattr(branch, col)) for k, col in PREF_COLUMNS.items()}


def task_alert(db: Session, task: ServiceTask, branch: Branch, *, repeat: bool = False, reassigned: bool = False) -> None:
    """Push a guest request (waiter / cleaning / bill) to every service screen in the branch, if the manager has that
    alert on. All waiters hear new requests (whoever is free can go); the toast names the assigned waiter."""
    cat = CATEGORY.get(task.type)
    if not cat or not prefs(branch)[cat]:
        return
    table = db.get(DiningTable, task.table_id) if task.table_id else None
    assignee = db.get(StaffUser, task.assignee_id) if task.assignee_id else None
    realtime.queue(db, task.tenant_id, branch.id, {
        "type": "task.new", "need": "tasks.use", "category": cat,
        "task": {"id": task.id, "type": task.type, "table": table.code if table else None, "table_id": task.table_id,
                 "note": task.note, "assignee_id": task.assignee_id,
                 "assignee_name": assignee.full_name if assignee else None,
                 "repeat_count": task.repeat_count, "repeat": repeat, "reassigned": reassigned},
    })


def kitchen_alert(db: Session, order: Order, branch: Branch, *, table: str | None, items: int) -> None:
    """Push a new ticket to the kitchen display, if the manager has kitchen alerts on."""
    if items <= 0 or not prefs(branch)["kitchen"]:
        return
    realtime.queue(db, order.tenant_id, branch.id, {
        "type": "order.new", "need": "kitchen.use",
        "order": {"id": order.id, "public_no": order.public_no, "channel": order.channel, "table": table,
                  "guest_label": order.guest_label, "items": items},
    })


def prefs_changed(db: Session, branch: Branch) -> None:
    realtime.queue(db, branch.tenant_id, branch.id, {"type": "prefs", "need": None, "prefs": prefs(branch)})
