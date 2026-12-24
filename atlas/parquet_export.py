"""Parquet copies of the symbols and relationships, for an SQL console in the browser (DuckDB-Wasm, loaded only when opened).

* parquet/symbols.parquet: one row per symbol, the same columns as the symbol shards.
* parquet/relationships.parquet: one row per relationship, the same columns as the relationship shards.

Columnar and compressed, so a query reads only the columns and row groups it needs over HTTP range requests.
"""
from __future__ import annotations

from pathlib import Path

PARQUET_DIR = "parquet"
SYMBOLS = f"{PARQUET_DIR}/symbols.parquet"
RELATIONSHIPS = f"{PARQUET_DIR}/relationships.parquet"


def write_parquet(output_dir: Path, symbols: list[dict], rels: list[dict]) -> list[str]:
    import pyarrow as pa
    import pyarrow.parquet as pq
    (output_dir / PARQUET_DIR).mkdir(parents=True, exist_ok=True)
    for name, rows in ((SYMBOLS, symbols), (RELATIONSHIPS, rels)):
        table = pa.Table.from_pylist(rows) if rows else pa.table({})
        pq.write_table(table, output_dir / name, compression="zstd", row_group_size=20_000)
    return [SYMBOLS, RELATIONSHIPS]
