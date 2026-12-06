"""Background jobs: stored-timer task escalation, outbox delivery, daily win-back automation."""
import logging

from apscheduler.schedulers.background import BackgroundScheduler

from app.core.db import SessionLocal
from app.services import mailer, tasks

log = logging.getLogger("restonex.worker")


def _run(name: str, fn) -> None:
    db = SessionLocal()
    try:
        n = fn(db)
        db.commit()
        if n:
            log.info("%s: %s", name, n)
    except Exception:  # noqa: BLE001 — a failing job must never kill the scheduler
        db.rollback()
        log.exception("job %s failed", name)
    finally:
        db.close()


def escalate_job():
    _run("escalate", tasks.escalate_overdue)


def deliver_job():
    _run("deliver", mailer.deliver_pending)


def winback_job():
    _run("win_back", mailer.run_win_back)


def start() -> BackgroundScheduler:
    sched = BackgroundScheduler(timezone="UTC")
    sched.add_job(escalate_job, "interval", seconds=10, id="escalate", max_instances=1, coalesce=True)
    sched.add_job(deliver_job, "interval", seconds=15, id="deliver", max_instances=1, coalesce=True)
    sched.add_job(winback_job, "interval", minutes=30, id="win_back", max_instances=1, coalesce=True)
    sched.start()
    return sched
