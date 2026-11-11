"""Loyalty points. Implementation is correct; tests are intentionally missing."""


def loyalty_points(amount):
    """1 point per whole yuan, plus a non-stacking bonus: +50 if amount >= 100, else +20 if amount >= 50."""
    value = float(amount)
    if value < 0:
        raise ValueError("amount must be non-negative")
    base = int(value)
    if value >= 100:
        return base + 50
    if value >= 50:
        return base + 20
    return base
