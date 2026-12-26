"""Test configuration.

The secret-key gate lives in front of the browser sign-in form. Existing API
tests create accounts and demo sessions directly, so they run with the gate
disabled. The gate itself is verified manually and with curl.
"""
import os

os.environ["ACCESS_KEY"] = ""
