from shopkit.pricing import add_tax, apply_discount, parse_price


def test_parse_price_plain_and_symbols():
    assert parse_price("12.50") == 12.5
    assert parse_price("$12.50") == 12.5
    assert parse_price("¥12.50") == 12.5


def test_apply_discount():
    assert apply_discount(100, 0.2) == 80.0


def test_add_tax_after_discount():
    # 100, 10% off -> 90, then 10% tax -> 99.00
    assert add_tax(100, tax_rate=0.1, discount_rate=0.1) == 99.0
