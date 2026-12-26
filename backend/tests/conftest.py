"""Test configuration.

The secret-key gate lives in front of the browser sign-in form. Existing API
tests create accounts and demo sessions directly, so they run with the gate
disabled. The gate itself is verified manually and with curl.
"""
import os

os.environ["ACCESS_KEY"] = ""
# Free public market sources (Yahoo Finance, Frankfurter, US Treasury, FRED) are
# switched off by default so endpoint tests stay offline and deterministic. Tests
# that cover those adapters build their own service with the setting on.
os.environ["FREE_DATA_SOURCES"] = "false"
