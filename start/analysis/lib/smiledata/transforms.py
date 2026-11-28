"""Data transformation functions for converting to DataFrames."""

from __future__ import annotations

from typing import Any

import polars as pl

from .participant import Participant


def flatten_nested(data: dict[str, Any], prefix: str = "") -> dict[str, Any]:
    """Flatten nested dictionaries for DataFrame conversion.

    Args:
        data: Dictionary to flatten.
        prefix: Prefix to add to keys (used for recursion).

    Returns:
        Flattened dictionary with dot-separated keys.

    Example:
        >>> flatten_nested({"a": {"b": 1}})
        {"a.b": 1}
    """
    result: dict[str, Any] = {}
    for key, value in data.items():
        new_key = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            result.update(flatten_nested(value, new_key))
        else:
            result[new_key] = value
    return result


def study_data_to_df(
    participants: list[Participant],
    include_participant_id: bool = True,
) -> pl.DataFrame:
    """Convert study_data from multiple participants to a single DataFrame.

    Args:
        participants: List of Participant objects.
        include_participant_id: Whether to include participant_id column.

    Returns:
        DataFrame with one row per trial, all participants combined.
    """
    all_rows = []
    for p in participants:
        for trial in p.study_data:
            row = dict(trial)
            if include_participant_id:
                row["participant_id"] = p.id
            all_rows.append(row)

    if not all_rows:
        return pl.DataFrame()

    return pl.DataFrame(all_rows)


def demographics_to_df(participants: list[Participant]) -> pl.DataFrame:
    """Extract demographics into a DataFrame.

    Args:
        participants: List of Participant objects.

    Returns:
        DataFrame with one row per participant, containing demographics.
    """
    rows = []
    for p in participants:
        row: dict[str, Any] = {"participant_id": p.id}
        if p.demographics:
            row.update(p.demographics)
        rows.append(row)

    if not rows:
        return pl.DataFrame()

    return pl.DataFrame(rows)


def page_data_to_df(participants: list[Participant], page_name: str) -> pl.DataFrame:
    """Extract specific page data into a DataFrame.

    Extracts data from pageData_<page_name> fields and flattens
    the visit-based structure, one row per recorded entry.

    Besides the recorded fields, each row has:

    - participant_id
    - visit, index: the visit (one load of the page) and the entry's position
      within it. A page reload starts a new visit, so index restarts there.
    - sitting, sitting_index: the sitting (one attempt at the page, with its
      reloads merged) and the entry's position within it. Sort or group by
      these to get the trial order. See Participant.page_visits().
    - timestamp: when the entry was recorded, if available.

    A recorded field with one of these names replaces that column.

    Args:
        participants: List of Participant objects.
        page_name: The page/route name (without 'pageData_' prefix).

    Returns:
        DataFrame with page data from all participants.
    """
    all_rows = []
    for p in participants:
        for info, data in p._page_data_rows(page_name):
            all_rows.append({"participant_id": p.id, **info, **data})

    if not all_rows:
        return pl.DataFrame()

    return pl.DataFrame(all_rows)


def reloads_to_df(
    participants: list[Participant], page_name: str | None = None
) -> pl.DataFrame:
    """List page reloads across participants, one row per reload.

    Args:
        participants: List of Participant objects.
        page_name: Limit to one page. If None, every page is checked.

    Returns:
        DataFrame with participant_id, page, visit, sitting, timestamp and
        gap_ms (see Participant.reloads(), which also says what else is
        counted as a reload). Empty if nobody reloaded.
    """
    rows = [
        {"participant_id": p.id, **reload}
        for p in participants
        for reload in p.reloads(page_name)
    ]
    schema = {
        "participant_id": pl.String,
        "page": pl.String,
        "visit": pl.Int64,
        "sitting": pl.Int64,
        "timestamp": pl.Int64,
        "gap_ms": pl.Int64,
    }
    return pl.DataFrame(rows, schema=schema)


def conditions_to_df(participants: list[Participant]) -> pl.DataFrame:
    """Extract experimental conditions into a DataFrame.

    Args:
        participants: List of Participant objects.

    Returns:
        DataFrame with one row per participant, containing conditions.
    """
    rows = []
    for p in participants:
        row: dict[str, Any] = {"participant_id": p.id}
        row.update(p.conditions)
        rows.append(row)

    if not rows:
        return pl.DataFrame()

    return pl.DataFrame(rows)
