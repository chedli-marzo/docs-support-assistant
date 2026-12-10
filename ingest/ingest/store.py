"""The database edge: writes documents, chunks and index_runs. Checked on staging."""

from datetime import datetime

import psycopg

from ingest.chunks import Chunk
from ingest.embed import Vector
from ingest.pages import Page

UPSERT_DOCUMENT = """
insert into documents (url, title, content_hash, fetched_at)
values (%s, %s, %s, %s)
on conflict (url) do update set
  title = excluded.title,
  content_hash = excluded.content_hash,
  fetched_at = excluded.fetched_at,
  updated_at = now()
returning id
"""

INSERT_CHUNK = """
insert into chunks (document_id, content, heading_anchor, token_count, embedding_v1)
values (%s, %s, %s, %s, %s::extensions.vector)
"""

CLOSE_RUN = """
update index_runs set
  finished_at = now(),
  status = %s,
  error = %s,
  pages = (select count(*) from documents),
  chunks = (select count(*) from chunks)
where id = %s
returning pages, chunks
"""


class Store:
    """The run's row opens and closes on short connections of its own, so a
    broken work connection can still close it. The other writes share one work
    connection, opened at the first of them, after the pages are fetched."""

    def __init__(self, db_url: str):
        self.db_url = db_url
        self._conn: psycopg.Connection | None = None

    def open_run(self, base_url: str) -> int:
        with self._connect() as conn:
            sql = "insert into index_runs (base_url) values (%s) returning id"
            (run_id,) = conn.execute(sql, (base_url,)).fetchone()
        return run_id

    def delete_missing(self, urls: list[str]) -> int:
        """Deletes the pages not in `urls`; their chunks go with them (cascade)."""
        sql = "delete from documents where not (url = any(%s))"
        return self._work().execute(sql, (urls,)).rowcount

    def touch(self, fetched: dict[str, datetime]) -> None:
        sql = "update documents set fetched_at = %s where url = %s"
        with self._work().cursor() as cursor:
            cursor.executemany(sql, [(at, url) for url, at in fetched.items()])

    def save_page(
        self,
        page: Page,
        fetched_at: datetime,
        chunks: list[Chunk],
        vectors: list[Vector],
    ) -> None:
        """Replaces the page's row and chunks in one transaction."""
        conn = self._work()
        with conn.transaction():
            row = (page.url, page.title, page.content_hash, fetched_at)
            (document_id,) = conn.execute(UPSERT_DOCUMENT, row).fetchone()
            conn.execute("delete from chunks where document_id = %s", (document_id,))
            rows = [
                (document_id, c.content, c.heading_anchor, c.token_count, _text(v))
                for c, v in zip(chunks, vectors, strict=True)
            ]
            with conn.cursor() as cursor:
                cursor.executemany(INSERT_CHUNK, rows)

    def close_run(self, run_id: int, status: str, error: str | None) -> tuple[int, int]:
        with self._connect() as conn:
            pages, chunks = conn.execute(CLOSE_RUN, (status, error, run_id)).fetchone()
        return pages, chunks

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()

    def _connect(self) -> psycopg.Connection:
        return psycopg.connect(self.db_url, connect_timeout=10)

    def _work(self) -> psycopg.Connection:
        if self._conn is None:
            # autocommit: each statement commits, except inside conn.transaction().
            self._conn = psycopg.connect(
                self.db_url, connect_timeout=10, autocommit=True
            )
        return self._conn


def _text(vector: Vector) -> str:
    """pgvector's text form, so no pgvector package is needed."""
    return "[" + ",".join(map(str, vector)) + "]"
