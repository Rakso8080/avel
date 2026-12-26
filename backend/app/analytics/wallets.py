"""Read-only wallet data through public RPC endpoints.

No seed phrase, private key or signature material is handled here. Addresses are
public identifiers. Balances come from public JSON-RPC endpoints; token values
use the platform market-data layer. Tokens without a price feed are shown with
no value instead of an invented price.

Signed transactions are built and approved inside the user's own wallet in the
browser (see ``frontend/src/lib/walletTx.ts``); this module never signs.
"""
from __future__ import annotations

import re
import time
from typing import Any

import httpx

from ..config import Settings

SOLSCAN = "https://solscan.io"
FINALIZED = "confirmed"

CHAINS: dict[str, dict[str, Any]] = {
    "solana": {
        "label": "Solana",
        "network": "Solana mainnet-beta",
        "native_symbol": "SOL",
        "explorer": SOLSCAN,
        "kind": "solana",
    },
    "ethereum": {
        "label": "Ethereum",
        "network": "Ethereum Mainnet",
        "native_symbol": "ETH",
        "explorer": "https://etherscan.io",
        "kind": "evm",
        "chain_id": 1,
    },
    "base": {
        "label": "Base",
        "network": "Base",
        "native_symbol": "ETH",
        "explorer": "https://basescan.org",
        "kind": "evm",
        "chain_id": 8453,
    },
    "arbitrum": {
        "label": "Arbitrum",
        "network": "Arbitrum One",
        "native_symbol": "ETH",
        "explorer": "https://arbiscan.io",
        "kind": "evm",
        "chain_id": 42161,
    },
    "optimism": {
        "label": "Optimism",
        "network": "OP Mainnet",
        "native_symbol": "ETH",
        "explorer": "https://optimistic.etherscan.io",
        "kind": "evm",
        "chain_id": 10,
    },
    "polygon": {
        "label": "Polygon",
        "network": "Polygon PoS",
        "native_symbol": "POL",
        "explorer": "https://polygonscan.com",
        "kind": "evm",
        "chain_id": 137,
    },
}
EVM_CHAINS = tuple(k for k, v in CHAINS.items() if v["kind"] == "evm")

SOLANA_MINTS: dict[str, dict[str, Any]] = {
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v": {"symbol": "USDC", "name": "USD Coin", "decimals": 6},
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB": {"symbol": "USDT", "name": "Tether USD", "decimals": 6},
    "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN": {"symbol": "JUP", "name": "Jupiter", "decimals": 6},
    "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263": {"symbol": "BONK", "name": "Bonk", "decimals": 5},
    "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R": {"symbol": "RAY", "name": "Raydium", "decimals": 6},
    "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm": {"symbol": "WIF", "name": "dogwifhat", "decimals": 6},
}
TOKEN_PROGRAMS = (
    "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
)
EVM_TOKENS: dict[str, list[tuple[str, str, int]]] = {
    "ethereum": [
        ("USDC", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", 6),
        ("USDT", "0xdac17f958d2ee523a2206206994597c13d831ec7", 6),
        ("DAI", "0x6b175474e89094c44da98b954eedeac495271d0f", 18),
        ("WETH", "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", 18),
        ("WBTC", "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", 8),
    ],
    "base": [
        ("USDC", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", 6),
        ("WETH", "0x4200000000000000000000000000000000000006", 18),
        ("DAI", "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", 18),
    ],
    "arbitrum": [
        ("USDC", "0xaf88d065e77c8cc2239327c5edb3a432268e5831", 6),
        ("USDT", "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", 6),
        ("WETH", "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", 18),
        ("WBTC", "0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f", 8),
    ],
    "optimism": [
        ("USDC", "0x0b2c639c533813f4aa9d7837caf62653d097ff85", 6),
        ("USDT", "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58", 6),
        ("WETH", "0x4200000000000000000000000000000000000006", 18),
    ],
    "polygon": [
        ("USDC", "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", 6),
        ("USDT", "0xc2132d05d31c914a87c6611c10748aeb04b58e8f", 6),
        ("WETH", "0x7ceb23fd6bc0add59e62ac25578270cff1b9f619", 18),
    ],
}
STABLECOINS = {"USDC", "USDT", "DAI"}
PRICE_ALIASES = {"WETH": "ETH", "WBTC": "BTC"}


class WalletError(Exception):
    """Raised when wallet input or an RPC call fails."""


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out and out not in (float("inf"), float("-inf")) else None


_B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def _b58decode(text: str) -> bytes:
    n = 0
    for char in text:
        idx = _B58.find(char)
        if idx < 0:
            raise ValueError("invalid base58 character")
        n = n * 58 + idx
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    pad = len(text) - len(text.lstrip("1"))
    return b"\x00" * pad + raw


def validate_wallet_address(chain: str, address: str) -> tuple[bool, str, str]:
    """Return (ok, normalized_address, error)."""
    c = (chain or "").strip().lower()
    if c not in CHAINS:
        return False, "", f"Unsupported chain '{chain}'. Supported: {', '.join(CHAINS)}."
    addr = (address or "").strip()
    if CHAINS[c]["kind"] == "solana":
        if not re.fullmatch(r"[1-9A-HJ-NP-Za-km-z]{32,44}", addr):
            return False, "", "This is not a valid Solana address (base58, 32-44 characters)."
        try:
            if len(_b58decode(addr)) != 32:
                return False, "", "This is not a valid Solana address (decoded length is not 32 bytes)."
        except ValueError:
            return False, "", "This is not a valid Solana address."
        return True, addr, ""
    if not re.fullmatch(r"0x[0-9a-fA-F]{40}", addr):
        return False, "", "This is not a valid EVM address (0x followed by 40 hex characters)."
    return True, addr.lower(), ""


def rpc_url_for(chain: str, settings: Settings) -> str:
    if CHAINS[chain]["kind"] == "solana":
        return settings.solana_rpc_url
    url = settings.evm_rpc_map.get(chain)
    if not url:
        raise WalletError(f"No RPC endpoint is configured for {CHAINS[chain]['label']}. Set EVM_RPC_URLS on the server.")
    return url


def _host(url: str) -> str:
    try:
        return url.split("//", 1)[1].split("/", 1)[0]
    except IndexError:
        return url


async def _json_rpc_post(client: httpx.AsyncClient, url: str, method: str, params: list[Any]) -> Any:
    try:
        resp = await client.post(url, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, headers={"Content-Type": "application/json"})
    except httpx.HTTPError as exc:
        raise WalletError(f"RPC request failed ({exc.__class__.__name__}). Check the network and the RPC endpoint.") from exc
    if resp.status_code >= 400:
        raise WalletError(f"RPC endpoint returned HTTP {resp.status_code}.")
    try:
        body = resp.json()
    except ValueError as exc:
        raise WalletError("RPC endpoint returned an unreadable response.") from exc
    if isinstance(body, dict) and body.get("error"):
        err = body["error"]
        raise WalletError(f"RPC error: {str(err.get('message') if isinstance(err, dict) else err)[:200]}")
    return body.get("result") if isinstance(body, dict) else None


async def _solana_balances(client: httpx.AsyncClient, url: str, address: str) -> tuple[float, list[dict[str, Any]], list[dict[str, Any]]]:
    bal = await _json_rpc_post(client, url, "getBalance", [address, {"commitment": FINALIZED}])
    lamports = _num((bal or {}).get("value") if isinstance(bal, dict) else bal) or 0.0
    native = lamports / 1e9
    totals: dict[str, dict[str, Any]] = {}
    for program in TOKEN_PROGRAMS:
        try:
            result = await _json_rpc_post(client, url, "getTokenAccountsByOwner", [address, {"programId": program}, {"encoding": "jsonParsed", "commitment": FINALIZED}])
        except WalletError:
            continue
        rows = result.get("value") if isinstance(result, dict) else None
        for row in rows or []:
            info = (((row or {}).get("account") or {}).get("data") or {}).get("parsed", {}).get("info", {}) if isinstance(row, dict) else {}
            mint = str(info.get("mint") or "")
            amount = _num((info.get("tokenAmount") or {}).get("uiAmount"))
            if not mint or amount is None or amount <= 0:
                continue
            meta = SOLANA_MINTS.get(mint, {"symbol": "", "name": "", "decimals": int((info.get("tokenAmount") or {}).get("decimals") or 0)})
            entry = totals.setdefault(mint, {"mint": mint, "symbol": meta["symbol"], "name": meta["name"], "quantity": 0.0, "decimals": meta["decimals"]})
            entry["quantity"] += amount
    txs: list[dict[str, Any]] = []
    try:
        sigs = await _json_rpc_post(client, url, "getSignaturesForAddress", [address, {"limit": 10}])
        for row in sigs if isinstance(sigs, list) else []:
            if isinstance(row, dict) and row.get("signature"):
                txs.append({
                    "signature": row["signature"], "slot": row.get("slot"), "block_time": row.get("blockTime"),
                    "err": row.get("err") is not None, "explorer_url": f"{SOLSCAN}/tx/{row['signature']}",
                })
    except WalletError:
        pass
    return native, list(totals.values()), txs


async def _evm_balances(client: httpx.AsyncClient, url: str, chain: str, address: str) -> tuple[float, list[dict[str, Any]]]:
    tokens = EVM_TOKENS.get(chain, [])
    batch: list[dict[str, Any]] = [{"jsonrpc": "2.0", "id": 0, "method": "eth_getBalance", "params": [address, "latest"]}]
    for idx, (_sym, contract, _dec) in enumerate(tokens, start=1):
        data = "0x70a08231" + address[2:].lower().rjust(64, "0")
        batch.append({"jsonrpc": "2.0", "id": idx, "method": "eth_call", "params": [{"to": contract, "data": data}, "latest"]})
    try:
        resp = await client.post(url, json=batch, headers={"Content-Type": "application/json"})
    except httpx.HTTPError as exc:
        raise WalletError(f"RPC request failed ({exc.__class__.__name__}). Check the network and the RPC endpoint.") from exc
    if resp.status_code >= 400:
        raise WalletError(f"RPC endpoint returned HTTP {resp.status_code}.")
    try:
        rows = resp.json()
    except ValueError as exc:
        raise WalletError("RPC endpoint returned an unreadable response.") from exc
    if not isinstance(rows, list):
        raise WalletError("RPC endpoint returned an unexpected response.")
    by_id: dict[int, Any] = {}
    for row in rows:
        if isinstance(row, dict) and row.get("id") is not None:
            if row.get("error"):
                raise WalletError(f"RPC error: {str(row['error'].get('message') if isinstance(row['error'], dict) else row['error'])[:200]}")
            by_id[int(row["id"])] = row.get("result")
    try:
        native = int(str(by_id.get(0) or "0x0"), 16) / 1e18
    except ValueError:
        native = 0.0
    holdings: list[dict[str, Any]] = []
    for idx, (sym, contract, decimals) in enumerate(tokens, start=1):
        try:
            raw = int(str(by_id.get(idx) or "0x0"), 16)
        except ValueError:
            raw = 0
        amount = raw / (10 ** decimals) if raw > 0 else 0.0
        if amount > 0:
            holdings.append({"contract": contract, "symbol": sym, "name": sym, "quantity": amount, "decimals": decimals})
    return native, holdings


def assign_values(native_symbol: str, native_amount: float, tokens: list[dict[str, Any]], quotes: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Value a wallet's native balance and tokens using the price map.

    Token values use a market quote when available. Stablecoins are valued at
    their $1.00 peg with a visible assumption label. Everything else stays
    unpriced (value None).
    """
    def price_for(symbol: str) -> dict[str, Any]:
        lookup = PRICE_ALIASES.get(symbol.upper(), symbol.upper())
        q = quotes.get(lookup)
        if q and q.get("price") is not None:
            return {"price": float(q["price"]), "price_source": q.get("source_label") or q.get("source") or "Market data", "price_is_demo": bool(q.get("is_demo")), "assumed": False}
        if symbol.upper() in STABLECOINS:
            return {"price": 1.0, "price_source": "Stablecoin $1.00 peg (assumption)", "price_is_demo": False, "assumed": True}
        if symbol.upper() == "POL":
            return {"price": None, "price_source": "No price feed for POL in the catalog", "price_is_demo": False, "assumed": False}
        return {"price": None, "price_source": "No price feed for this token", "price_is_demo": False, "assumed": False}

    native_price = price_for(native_symbol)
    native_value = round(native_amount * native_price["price"], 2) if native_price["price"] is not None else None
    out_tokens: list[dict[str, Any]] = []
    for token in tokens:
        sym = str(token.get("symbol") or "")
        price = price_for(sym) if sym else {"price": None, "price_source": "Unknown token (no symbol mapping)", "price_is_demo": False, "assumed": False}
        qty = float(token.get("quantity") or 0.0)
        value = round(qty * price["price"], 2) if price["price"] is not None else None
        out_tokens.append({
            **token,
            "price": price["price"],
            "price_source": price["price_source"],
            "price_is_demo": price["price_is_demo"],
            "value": value,
        })
    known = [v for v in [native_value] + [t["value"] for t in out_tokens] if v is not None]
    unpriced = ([] if native_value is not None or native_amount <= 0 else [native_symbol]) + [t.get("symbol") or t.get("mint") or t.get("contract") or "?" for t in out_tokens if t["value"] is None]
    return {
        "native": {
            "symbol": native_symbol, "quantity": native_amount,
            "price": native_price["price"], "price_source": native_price["price_source"], "price_is_demo": native_price["price_is_demo"], "value": native_value,
        },
        "tokens": out_tokens,
        "total_value": round(sum(known), 2) if known else 0.0,
        "unpriced": unpriced,
    }


async def fetch_wallet_raw(chain: str, address: str, settings: Settings, client: httpx.AsyncClient | None = None) -> dict[str, Any]:
    """Fetch public balances and recent activity for one address. Raises WalletError on failure."""
    c = (chain or "").lower()
    if c not in CHAINS:
        raise WalletError(f"Unsupported chain: {chain}")
    ok, normalized, error = validate_wallet_address(c, address)
    if not ok:
        raise WalletError(error)
    meta = CHAINS[c]
    url = rpc_url_for(c, settings)
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=18.0, headers={"User-Agent": "AvelTradingPannel/0.1"})
    try:
        if meta["kind"] == "solana":
            native_amount, tokens, txs = await _solana_balances(client, url, normalized)
            tx_note = "Recent Solana transactions from the public RPC (last 10 signatures)."
        else:
            native_amount, tokens = await _evm_balances(client, url, c, normalized)
            txs = []
            tx_note = "EVM transaction history needs an indexer API key. Balances are read live from the public RPC; open the explorer for history."
    finally:
        if own_client:
            await client.aclose()
    return {
        "chain": c,
        "chain_label": meta["label"],
        "network": meta["network"],
        "address": normalized,
        "explorer_url": f"{meta['explorer']}/address/{normalized}",
        "rpc_host": _host(url),
        "source": "On-chain (public RPC)",
        "as_of": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "native_symbol": meta["native_symbol"],
        "native_amount": native_amount,
        "raw_tokens": tokens,
        "transactions": txs,
        "transaction_note": tx_note,
    }


def pricing_symbols_for_raw(raw: dict[str, Any]) -> list[str]:
    """Catalog symbols that can price a wallet's native balance and tokens."""
    from ..marketdata.catalog import BY_SYMBOL

    wanted: set[str] = set()
    for token in raw.get("raw_tokens") or []:
        sym = str(token.get("symbol") or "").upper()
        if sym:
            wanted.add(PRICE_ALIASES.get(sym, sym))
    native_sym = str(raw.get("native_symbol") or "").upper()
    if native_sym:
        wanted.add(PRICE_ALIASES.get(native_sym, native_sym))
    return sorted(s for s in wanted if s in BY_SYMBOL)


async def fetch_wallet_chain(chain: str, address: str, settings: Settings, quotes: dict[str, dict[str, Any]], client: httpx.AsyncClient | None = None) -> dict[str, Any]:
    """Fetch public balances and value them with a caller-provided price map."""
    raw = await fetch_wallet_raw(chain, address, settings, client)
    valued = assign_values(raw["native_symbol"], raw["native_amount"], raw["raw_tokens"], quotes)
    raw.pop("raw_tokens", None)
    raw.pop("native_symbol", None)
    raw.pop("native_amount", None)
    return {**raw, **valued}
