"""Tests for sittings: visits split by page reloads, merged back together."""

import pytest

from smiledata import Participant, SmileDataset
from smiledata.transforms import page_data_to_df, reloads_to_df


def _trials(first: int, last: int, t0: int) -> dict:
    """A visit holding trials first..last, one second apart starting at t0."""
    n = last - first + 1
    return {
        "timestamps": [t0 + 1000 * i for i in range(n)],
        "data": [{"trial": first + i} for i in range(n)],
    }


@pytest.fixture
def reloaded_data() -> dict:
    """A 9-trial Stroop task reloaded after trial 4, and a quiz taken twice.

    The quiz was failed, the participant went back to the instructions and
    took it again: a deliberate return, with another route in between.
    """
    return {
        "id": "reloader",
        "routeOrder": [
            {"route": "instructions", "timestamp": 1000, "timeDelta": 1000},
            {"route": "quiz", "timestamp": 2000, "timeDelta": 1000},
            {"route": "instructions", "timestamp": 3000, "timeDelta": 1000},
            {"route": "quiz", "timestamp": 4000, "timeDelta": 1000},
            {"route": "stroop", "timestamp": 5000, "timeDelta": 5000},
            {"route": "stroop", "timestamp": 10000, "timeDelta": 90000},
            {"route": "thanks", "timestamp": 100000, "timeDelta": None},
        ],
        "pageData_quiz": {
            "visit_0": {"timestamps": [2500], "data": [{"passed": False}]},
            "visit_1": {"timestamps": [4500], "data": [{"passed": True}]},
        },
        "pageData_stroop": {
            "visit_0": _trials(1, 4, 5100),  # last entry at 8100
            "visit_1": _trials(5, 9, 20000),
        },
    }


@pytest.fixture
def reloader(reloaded_data) -> Participant:
    return Participant(reloaded_data)


class TestPageVisits:
    def test_reload_stays_in_the_same_sitting(self, reloader):
        visits = reloader.page_visits("stroop")
        assert [v["visit"] for v in visits] == [0, 1]
        assert [v["sitting"] for v in visits] == [0, 0]
        assert [v["resumed"] for v in visits] == [False, True]
        assert [v["timestamp"] for v in visits] == [5000, 10000]
        assert [v["n_entries"] for v in visits] == [4, 5]

    def test_return_from_another_page_is_a_new_sitting(self, reloader):
        visits = reloader.page_visits("quiz")
        assert [v["sitting"] for v in visits] == [0, 1]
        assert [v["resumed"] for v in visits] == [False, False]

    def test_reload_and_return_together(self):
        p = Participant(
            {
                "routeOrder": [
                    {"route": "task", "timestamp": 1},
                    {"route": "task", "timestamp": 2},
                    {"route": "help", "timestamp": 3},
                    {"route": "task", "timestamp": 4},
                    {"route": "task", "timestamp": 5},
                    {"route": "task", "timestamp": 6},
                ],
            }
        )
        visits = p.page_visits("task")
        assert [v["sitting"] for v in visits] == [0, 0, 1, 1, 1]
        assert [v["resumed"] for v in visits] == [False, True, False, True, True]

    def test_visits_missing_from_route_order_are_their_own_sittings(self, participant):
        # The shared fixture's routeOrder has no quiz entries.
        visits = participant.page_visits("quiz")
        assert [v["sitting"] for v in visits] == [0, 1]
        assert [v["timestamp"] for v in visits] == [None, None]

    def test_visit_with_no_data_is_listed(self):
        """Reloading twice before recording leaves a gap in the visit_N keys."""
        p = Participant(
            {
                "routeOrder": [{"route": "task", "timestamp": t} for t in (1, 2, 3)],
                "pageData_task": {
                    "visit_0": {"timestamps": [1], "data": [{"trial": 1}]},
                    "visit_2": {"timestamps": [4], "data": [{"trial": 2}]},
                },
            }
        )
        visits = p.page_visits("task")
        assert [v["n_entries"] for v in visits] == [1, 0, 1]
        assert [v["sitting"] for v in visits] == [0, 0, 0]

    def test_unknown_page(self, reloader):
        assert reloader.page_visits("nope") == []


class TestEntries:
    def test_sitting_index_counts_across_the_reload(self, reloader):
        entries = reloader.get_page_data_entries("stroop")
        assert [e["trial"] for e in entries] == list(range(1, 10))
        assert [e["index"] for e in entries] == [0, 1, 2, 3, 0, 1, 2, 3, 4]
        assert [e["sitting_index"] for e in entries] == list(range(9))
        assert {e["sitting"] for e in entries} == {0}

    def test_sitting_index_restarts_in_a_new_sitting(self, reloader):
        entries = reloader.get_page_data_entries("quiz")
        assert [(e["sitting"], e["sitting_index"]) for e in entries] == [(0, 0), (1, 0)]

    def test_visits_are_read_in_numeric_order(self):
        page = {f"visit_{n}": {"timestamps": [n], "data": [{"n": n}]} for n in (10, 2, 0)}
        p = Participant({"pageData_task": page})
        assert [e["n"] for e in p.get_page_data_entries("task")] == [0, 2, 10]

    def test_no_visit_info(self, reloader):
        entries = reloader.get_page_data_entries("stroop", include_visit_info=False)
        assert entries[0] == {"trial": 1}

    def test_entry_that_is_not_an_object(self):
        p = Participant({"pageData_task": {"visit_0": {"timestamps": [1], "data": [None, 7]}}})
        assert [e["value"] for e in p.get_page_data_entries("task")] == [None, 7]


class TestGetFormSitting:
    def test_sitting_spans_the_reload(self, reloader):
        # visit=0 stops at the reload; sitting=0 is the whole task.
        assert reloader.get_form("stroop", visit=0) == {"trial": 4}
        assert reloader.get_form("stroop", sitting=0) == {"trial": 9}

    def test_sitting_is_the_attempt(self, reloader):
        assert reloader.get_form("quiz", sitting=0) == {"passed": False}
        assert reloader.get_form("quiz", sitting=1) == {"passed": True}

    def test_missing_sitting(self, reloader):
        assert reloader.get_form("stroop", sitting=1) is None
        assert reloader.get_form("nope", sitting=0) is None


class TestReloads:
    def test_one_page(self, reloader):
        assert reloader.reloads("stroop") == [
            {"page": "stroop", "visit": 1, "sitting": 0, "timestamp": 10000, "gap_ms": 11900}
        ]

    def test_all_pages(self, reloader):
        assert [r["page"] for r in reloader.reloads()] == ["stroop"]

    def test_deliberate_return_is_not_a_reload(self, reloader):
        assert reloader.reloads("quiz") == []

    def test_gap_is_none_without_data_on_both_sides(self):
        p = Participant(
            {
                "routeOrder": [{"route": "task", "timestamp": t} for t in (1, 2, 3)],
                "pageData_task": {
                    "visit_0": {"timestamps": [10], "data": [{}]},
                    "visit_2": {"timestamps": [50], "data": [{}]},
                },
            }
        )
        # Two reloads in a row: the gap goes on the one that data follows.
        assert [r["gap_ms"] for r in p.reloads("task")] == [None, 40]

    def test_gap_does_not_reach_back_into_an_earlier_sitting(self):
        p = Participant(
            {
                "routeOrder": [
                    {"route": "task", "timestamp": 1},
                    {"route": "help", "timestamp": 2},
                    {"route": "task", "timestamp": 3},
                    {"route": "task", "timestamp": 4},
                ],
                "pageData_task": {
                    "visit_0": {"timestamps": [1], "data": [{}]},
                    "visit_2": {"timestamps": [9], "data": [{}]},
                },
            }
        )
        assert [r["gap_ms"] for r in p.reloads("task")] == [None]

    def test_no_route_order(self):
        assert Participant({}).reloads() == []

    def test_summary_marks_the_reload(self, reloader):
        lines = reloader.route_order_summary().splitlines()
        marked = [line for line in lines if "(reload)" in line]
        assert len(marked) == 1
        assert "stroop" in marked[0]


class TestDataFrames:
    def test_page_data_df_has_sitting_columns(self, reloader):
        df = SmileDataset([reloader]).to_page_data_df("stroop")
        assert df["sitting_index"].to_list() == list(range(9))
        assert df["sitting"].to_list() == [0] * 9
        assert df["index"].to_list() == [0, 1, 2, 3, 0, 1, 2, 3, 4]
        assert df["participant_id"].unique().to_list() == ["reloader"]

    def test_transform_matches_the_dataset_method(self, reloader):
        a = SmileDataset([reloader]).to_page_data_df("stroop")
        b = page_data_to_df([reloader], "stroop")
        assert a.equals(b)

    def test_recorded_field_replaces_a_helper_column(self):
        p = Participant(
            {"id": "x", "pageData_task": {"visit_0": {"timestamps": [1], "data": [{"index": 42}]}}}
        )
        assert page_data_to_df([p], "task")["index"].to_list() == [42]

    def test_reloads_df(self, reloader, participant):
        df = SmileDataset([reloader, participant]).reloads_df()
        assert df.columns == ["participant_id", "page", "visit", "sitting", "timestamp", "gap_ms"]
        assert df.to_dicts() == [
            {
                "participant_id": "reloader",
                "page": "stroop",
                "visit": 1,
                "sitting": 0,
                "timestamp": 10000,
                "gap_ms": 11900,
            }
        ]

    def test_reloads_df_empty_keeps_its_columns(self, participant):
        df = reloads_to_df([participant])
        assert df.height == 0
        assert "gap_ms" in df.columns

    def test_reloads_df_one_page(self, reloader):
        assert SmileDataset([reloader]).reloads_df("quiz").height == 0
        assert SmileDataset([reloader]).reloads_df("stroop").height == 1
