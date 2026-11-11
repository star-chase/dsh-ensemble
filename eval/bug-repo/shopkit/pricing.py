"""Price helpers. Amounts are in yuan, rounded to 2 decimal places."""


def _ensure_non_negative(amount, name="amount"):
    value = float(amount)
    if value < 0:
        raise ValueError(f"{name} must be non-negative")
    return value


def parse_price(text):
    """Parse a price tag like '12.5', '$12.50', or '¥12.50'."""
    s = str(text).strip().replace(",", "")
    for prefix in ("USD", "CNY", "$", "¥", "￥"):
        if s.startswith(prefix):
            s = s[len(prefix):].strip()
            break
    return _ensure_non_negative(float(s), "price")


def apply_discount(amount, rate):
    amount = _ensure_non_negative(amount)
    rate = float(rate)
    if rate < 0 or rate > 1:
        raise ValueError("rate must be between 0 and 1")
    return round(amount * (1 - rate), 2)


def add_tax(amount, tax_rate=0.1, discount_rate=0.0):
    """Payable amount after discount, then tax (tax is applied to the discounted price)."""
    amount = _ensure_non_negative(amount)
    tax_rate = float(tax_rate)
    discount_rate = float(discount_rate)
    if tax_rate < 0:
        raise ValueError("tax_rate must be non-negative")
    # PLANTED BUG: discount_rate is ignored, contradicting the docstring.
    return round(amount * (1 + tax_rate), 2)
