"""Inventory helpers."""


def _ensure_non_negative(amount, name="qty"):
    value = int(amount)
    if value < 0:
        raise ValueError(f"{name} must be non-negative")
    return value


def decrement_stock(stock, qty):
    """Subtract qty from stock. Refuse to go below zero."""
    stock = _ensure_non_negative(stock, "stock")
    qty = _ensure_non_negative(qty, "qty")
    # PLANTED BUG: negative stock is allowed.
    return stock - qty


def sorted_skus(items):
    """Return items sorted by price ascending, keeping equal-price rows."""
    rows = list(items or [])
    # PLANTED BUG: dict keyed by price drops SKUs that share a price.
    by_price = {item["price"]: item for item in rows}
    return [by_price[price] for price in sorted(by_price)]
