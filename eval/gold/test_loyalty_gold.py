"""Harness-only gold tests for loyalty_points. Not copied into worker workdirs."""
from shopkit.loyalty import loyalty_points
import pytest


def test_loyalty_tiers():
    assert loyalty_points(10) == 10
    assert loyalty_points(50) == 70
    assert loyalty_points(99.9) == 119
    assert loyalty_points(100) == 150
    assert loyalty_points(0) == 0


def test_loyalty_rejects_negative():
    with pytest.raises(ValueError):
        loyalty_points(-1)
