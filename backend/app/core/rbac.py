"""Permission catalogue and default system roles (PRD §3 actors / TDD §8.2)."""

PERMISSIONS: list[tuple[str, str, str]] = [
    ("dashboard.view", "Dashboard", "See the owner / manager dashboard"),
    ("reports.sales", "Reports", "See sales & revenue dashboards and reports"),
    ("pos.use", "POS", "Take orders at the POS"),
    ("orders.view", "Orders", "See orders"),
    ("orders.cancel", "Orders", "Cancel items that have not started cooking"),
    ("orders.cancel_started", "Orders", "Approve cancelling items already cooking (records waste)"),
    ("kitchen.use", "Kitchen", "Use the kitchen display: start / ready items"),
    ("kitchen.86", "Kitchen", "Mark items sold out (86) / available"),
    ("floor.view", "Floor", "See the floor & tables"),
    ("floor.manage", "Floor", "Seat, move and close tables"),
    ("table.unpaid_close", "Floor", "Close a table with an unpaid balance"),
    ("tasks.use", "Service", "Acknowledge and complete service tasks"),
    ("tasks.manage", "Service", "Reassign tasks and see escalations"),
    ("billing.collect", "Billing", "Bill tables and collect payments"),
    ("billing.discount", "Billing", "Give discounts up to 10%"),
    ("billing.discount_high", "Billing", "Approve discounts above 10% / complimentary"),
    ("shift.manage", "Billing", "Open / close cash shifts and payouts"),
    ("shift.signoff", "Billing", "Sign off cash variances at shift close"),
    ("menu.view", "Menu", "See the menu manager"),
    ("menu.edit", "Menu", "Create and edit menu items and categories"),
    ("menu.price", "Menu", "Change menu prices"),
    ("inventory.view", "Inventory", "See stock and the stock ledger"),
    ("inventory.manage", "Inventory", "Receive goods, record waste and counts, edit recipes"),
    ("finance.view", "Finance", "See P&L and VAT register"),
    ("finance.expense", "Finance", "Record expenses"),
    ("finance.approve", "Finance", "Approve expenses (four-eyes)"),
    ("customers.view", "Customers", "See customers and loyalty cards"),
    ("customers.manage", "Customers", "Adjust points and edit customers"),
    ("loyalty.manage", "Customers", "Configure loyalty rules, tiers and offers"),
    ("mailbox.view", "Mailbox", "See the mailbox and campaigns"),
    ("mailbox.send", "Mailbox", "Send campaigns and manage automations"),
    ("staff.manage", "Admin", "Manage staff accounts and roles"),
    ("settings.manage", "Admin", "Change restaurant settings"),
    ("audit.view", "Admin", "See the audit log"),
    ("insights.use", "AI Copilot", "Ask খবর নিন (Business Insights) about orders, tables, stock and customers"),
    ("insights.financial", "AI Copilot", "See revenue, expense and profit figures in খবর নিন"),
]

ALL = [p[0] for p in PERMISSIONS]

DEFAULT_ROLES: dict[str, dict] = {
    "owner": {"name": "Owner", "home": "dashboard", "desc": "Full access: profit, cash, menu, staff", "perms": ALL},
    "manager": {
        "name": "Manager", "home": "dashboard", "desc": "Runs the shift: approvals, floor, menu",
        "perms": [p for p in ALL if p not in ("staff.manage", "settings.manage", "insights.financial")],
    },
    "cashier": {
        "name": "Cashier", "home": "pos", "desc": "POS, bills, payments and shift close",
        "perms": ["pos.use", "orders.view", "orders.cancel", "floor.view", "billing.collect", "billing.discount",
                  "shift.manage", "customers.view", "tasks.use"],
    },
    "waiter": {
        "name": "Waiter", "home": "waiter", "desc": "Tasks, my tables, orders on the go",
        "perms": ["pos.use", "orders.view", "floor.view", "tasks.use", "billing.collect"],
    },
    "chef": {
        "name": "Chef", "home": "kitchen", "desc": "Kitchen display by station",
        "perms": ["kitchen.use", "kitchen.86", "orders.view", "inventory.view"],
    },
    "host": {
        "name": "Host", "home": "floor", "desc": "Floor map, seating and table moves",
        "perms": ["floor.view", "floor.manage", "orders.view", "tasks.use"],
    },
    "store": {
        "name": "Store keeper", "home": "inventory", "desc": "Stock, receiving, waste and counts",
        "perms": ["inventory.view", "inventory.manage", "menu.view"],
    },
    "accountant": {
        "name": "Accountant", "home": "finance", "desc": "Expenses, VAT register and P&L",
        "perms": ["finance.view", "finance.expense", "reports.sales", "inventory.view", "audit.view", "insights.use", "insights.financial"],
    },
}
