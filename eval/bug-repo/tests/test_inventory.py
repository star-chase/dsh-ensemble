import pytest
from shopkit.inventory import decrement_stock, sorted_skus


def test_decrement_happy_path():
    assert decrement_stock(10, 3) == 7


def test_decrement_rejects_negative():
    with pytest.raises(ValueError):
        decrement_stock(2, 5)


def test_sorted_skus_keeps_price_ties():
    items = [
        {"sku": "a", "price": 10},
        {"sku": "b", "price": 5},
        {"sku": "c", "price": 10},
    ]
    out = sorted_skus(items)
    assert [row["sku"] for row in out] == ["b", "a", "c"] or [row["sku"] for row in out] == ["b", "c", "a"]
    assert len(out) == 3
