"""Participant data model for Smile experiments."""

from __future__ import annotations

from typing import Any

import polars as pl


def _visit_keys(page_data: dict[str, Any]) -> list[tuple[int, str]]:
    """The visit_N keys of a pageData field as (N, key), in visit order."""
    keys = []
    for key in page_data:
        prefix, _, num = key.partition("_")
        if prefix == "visit" and num.isdigit():
            keys.append((int(num), key))
    return sorted(keys)


class Participant:
    """Represents a single participant's data from a Smile experiment.

    Wraps the raw dictionary data from a JSON export and provides
    convenient property accessors and methods for common operations.
    """

    def __init__(self, data: dict[str, Any]) -> None:
        """Initialize a Participant with raw data.

        Args:
            data: Dictionary containing participant data from JSON export.
        """
        self._data = data

    @property
    def id(self) -> str:
        """Participant document ID."""
        return self._data.get("id", "")

    @property
    def seed_id(self) -> str:
        """UUID used for random seeding."""
        return self._data.get("seedID", "")

    @property
    def consented(self) -> bool:
        """Whether the participant consented to the study."""
        return self._data.get("consented", False)

    @property
    def withdrawn(self) -> bool:
        """Whether the participant withdrew from the study."""
        return self._data.get("withdrawn", False)

    @property
    def done(self) -> bool:
        """Whether the participant completed the experiment."""
        return self._data.get("done", False)

    @property
    def is_complete(self) -> bool:
        """Whether the participant is considered complete.

        A participant is complete if they consented, finished (done),
        and did not withdraw.
        """
        return self.consented and self.done and not self.withdrawn

    @property
    def recruitment_service(self) -> str:
        """Recruitment service used (e.g., 'prolific', 'cloudresearch')."""
        return self._data.get("recruitmentService", "")

    @property
    def demographics(self) -> dict[str, Any] | None:
        """Demographic form data, or None if not collected.

        Returns the most recent submission from pageData_demograph.
        """
        return self._get_last_page_data_entry("demograph")

    @property
    def device_info(self) -> dict[str, Any] | None:
        """Device survey data, or None if not collected.

        Returns the most recent submission from pageData_device.
        """
        return self._get_last_page_data_entry("device")

    @property
    def feedback(self) -> dict[str, Any] | None:
        """Post-task feedback form data, or None if not collected.

        Returns the most recent submission from pageData_feedback.
        """
        return self._get_last_page_data_entry("feedback")

    @property
    def quiz(self) -> dict[str, Any] | None:
        """Quiz data (final attempt), or None if not collected.

        Returns the last quiz attempt. Use get_form('quiz', sitting=...) or
        get_form('quiz', all_visits=True) to get specific or all attempts.
        """
        return self._get_last_page_data_entry("quiz")

    def get_form(
        self,
        form_name: str,
        visit: int | None = None,
        all_visits: bool = False,
        sitting: int | None = None,
    ) -> dict[str, Any] | list[dict[str, Any]] | None:
        """Get form data with flexible access to visits and sittings.

        A visit is one load of the page, so a page reload starts a new visit.
        A sitting is one attempt at the page: the visits that follow each
        other with no other page in between (see page_visits()). To get the
        Nth attempt at a quiz, use sitting=N, not visit=N.

        Args:
            form_name: Form/page name (e.g., 'demograph', 'device', 'feedback', 'quiz').
            visit: If specified, get data from this specific visit number (0-indexed).
            all_visits: If True, return all entries from all visits as a list.
            sitting: If specified, get data from this sitting (0-indexed).

        Returns:
            - If all_visits=True: List of all entries with visit/sitting metadata.
            - If sitting is specified: The last entry of that sitting, or None.
            - If visit is specified: The last entry from that visit, or None.
            - Otherwise: The most recent entry (last visit, last item).
        """
        if all_visits:
            return self.get_page_data_entries(form_name)

        if sitting is not None:
            entries = [
                e
                for e in self._page_data_rows(form_name)
                if e[0]["sitting"] == sitting
            ]
            return dict(entries[-1][1]) if entries else None

        if visit is not None:
            return self._get_visit_entry(form_name, visit)

        return self._get_last_page_data_entry(form_name)

    def _get_visit_entry(
        self, page_name: str, visit: int
    ) -> dict[str, Any] | None:
        """Get the last data entry from a specific visit."""
        page_data = self.get_page_data(page_name)
        if not page_data:
            return None

        visit_key = f"visit_{visit}"
        visit_data = page_data.get(visit_key)
        if not visit_data:
            return None

        data_list = visit_data.get("data", [])
        return data_list[-1] if data_list else None

    def _get_last_page_data_entry(self, page_name: str) -> dict[str, Any] | None:
        """Get the last data entry from a page (most recent submission)."""
        page_data = self.get_page_data(page_name)
        if not page_data:
            return None

        visit_keys = [k for k in page_data.keys() if k.startswith("visit_")]
        if not visit_keys:
            return None

        visit_keys.sort(key=lambda k: int(k.split("_")[1]))
        last_visit = page_data.get(visit_keys[-1])
        if not last_visit:
            return None

        data_list = last_visit.get("data", [])
        return data_list[-1] if data_list else None

    def page_visits(self, page_name: str) -> list[dict[str, Any]]:
        """List every visit to a page, grouped into sittings.

        Each load of a page is a visit, and the data recorded during it is
        stored under visit_N. A page reload therefore starts a new visit, even
        though the participant carries on where they were. A sitting groups
        the visits that belong to one attempt at the page: visits that follow
        each other in routeOrder with no other page in between belong to the
        same sitting. Leaving the page and coming back starts a new one.

        A visit that resumes a sitting is nearly always a page reload. The
        one other cause is a return from a page that is not recorded in
        routeOrder: pages marked allowAlways, such as the withdraw page, are
        left out of it once the participant is in the study. The data cannot
        tell these two apart.

        Args:
            page_name: The page name (without 'pageData_' prefix).

        Returns:
            One dict per visit, in order, with:
            - visit: the visit number (matches the visit_N key).
            - sitting: the sitting number (0-indexed).
            - resumed: True if this visit carries on the sitting of the visit
              before it (a reload; see above), False if it starts a sitting.
            - timestamp: when the visit began (epoch ms), or None if the
              visit is not in routeOrder.
            - n_entries: how many data entries were recorded during it.

            A visit that is not in routeOrder (data exported without it, or
            recorded under another page's name) counts as its own sitting.
        """
        page_data = self.get_page_data(page_name) or {}
        recorded = {
            num: len((page_data.get(key) or {}).get("data", []))
            for num, key in _visit_keys(page_data)
        }

        # (timestamp, resumed) for each time the page appears in routeOrder.
        # recordPageData() numbers visits by counting these, so the Nth
        # appearance is visit N.
        loads = []
        previous = None
        for entry in self.route_order:
            route = entry.get("route")
            if route == page_name:
                loads.append((entry.get("timestamp"), previous == page_name))
            previous = route

        n_visits = max(len(loads), max(recorded, default=-1) + 1)
        visits = []
        sitting = -1
        for visit in range(n_visits):
            timestamp, resumed = loads[visit] if visit < len(loads) else (None, False)
            if not resumed:
                sitting += 1
            visits.append(
                {
                    "visit": visit,
                    "sitting": sitting,
                    "resumed": resumed,
                    "timestamp": timestamp,
                    "n_entries": recorded.get(visit, 0),
                }
            )
        return visits

    def reloads(self, page_name: str | None = None) -> list[dict[str, Any]]:
        """List the page reloads, for one page or for all of them.

        These are the visits page_visits() marks as resumed. A return from a
        page that is not recorded in routeOrder (an allowAlways page such as
        withdraw) is listed here too, because the data cannot tell it apart
        from a reload.

        Args:
            page_name: The page name (without 'pageData_' prefix). If None,
                every page in routeOrder is checked.

        Returns:
            One dict per reload, with:
            - page: the page name.
            - visit: the visit the reload started.
            - sitting: the sitting it belongs to.
            - timestamp: when the page loaded again (epoch ms).
            - gap_ms: time between the last entry recorded before the reload
              and the first one recorded after it, or None if either is
              missing. This includes the time the participant would have
              spent on that step anyway, so it is an upper bound on the time
              lost. When a page is reloaded several times with nothing
              recorded in between, the gap is on the last of those reloads.
        """
        if page_name is not None:
            pages = [page_name]
        else:
            pages = list(dict.fromkeys(r.get("route") for r in self.route_order))

        result = []
        for page in pages:
            if not page:
                continue
            page_data = self.get_page_data(page) or {}
            last_before: int | float | None = None
            current_sitting = None
            for v in self.page_visits(page):
                if v["sitting"] != current_sitting:
                    current_sitting = v["sitting"]
                    last_before = None
                stamps = (page_data.get(f"visit_{v['visit']}") or {}).get("timestamps", [])
                if v["resumed"]:
                    gap = None
                    if stamps and last_before is not None:
                        gap = stamps[0] - last_before
                    result.append(
                        {
                            "page": page,
                            "visit": v["visit"],
                            "sitting": v["sitting"],
                            "timestamp": v["timestamp"],
                            "gap_ms": gap,
                        }
                    )
                if stamps:
                    last_before = stamps[-1]
        return result

    def _page_data_rows(
        self, page_name: str
    ) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """Every entry recorded on a page, as (info, data) pairs in order.

        info has visit, index, sitting, sitting_index and, when there is one,
        timestamp. data is the entry as recorded (not copied).
        """
        page_data = self.get_page_data(page_name)
        if not page_data:
            return []

        sittings = {v["visit"]: v["sitting"] for v in self.page_visits(page_name)}
        counts: dict[int, int] = {}
        rows = []
        for visit_num, visit_key in _visit_keys(page_data):
            visit_data = page_data.get(visit_key) or {}
            timestamps = visit_data.get("timestamps", [])
            sitting = sittings[visit_num]
            for i, data in enumerate(visit_data.get("data", [])):
                info: dict[str, Any] = {
                    "visit": visit_num,
                    "index": i,
                    "sitting": sitting,
                    "sitting_index": counts.get(sitting, 0),
                }
                counts[sitting] = info["sitting_index"] + 1
                if i < len(timestamps):
                    info["timestamp"] = timestamps[i]
                rows.append((info, data if isinstance(data, dict) else {"value": data}))
        return rows

    def get_page_data_entries(
        self, page_name: str, include_visit_info: bool = True
    ) -> list[dict[str, Any]]:
        """Get all data entries from a page across all visits.

        Args:
            page_name: The page name (without 'pageData_' prefix).
            include_visit_info: If True, add these fields to each entry:
                'visit' and 'index' (the position within the visit), 'sitting'
                and 'sitting_index' (the position within the sitting, which
                keeps counting across page reloads; see page_visits()), and
                'timestamp'.

        Returns:
            List of all data entries, in the order they were recorded.
        """
        entries = []
        for info, data in self._page_data_rows(page_name):
            entry = dict(data)
            if include_visit_info:
                entry.update(info)
            entries.append(entry)
        return entries

    @property
    def conditions(self) -> dict[str, Any]:
        """Experimental conditions assigned to this participant."""
        return self._data.get("conditions", {})

    @property
    def config(self) -> dict[str, Any]:
        """Smile configuration used for this participant's session."""
        return self._data.get("smileConfig", {})

    @property
    def github_info(self) -> dict[str, Any]:
        """GitHub provenance information for this data."""
        return self.config.get("github", {})

    @property
    def git_commit(self) -> str:
        """Git commit hash that generated this data."""
        return self.github_info.get("lastCommitHash", "")

    @property
    def git_branch(self) -> str:
        """Git branch that generated this data."""
        return self.github_info.get("branch", "")

    @property
    def git_repo(self) -> str:
        """GitHub repository name."""
        return self.github_info.get("repoName", "")

    @property
    def git_owner(self) -> str:
        """GitHub repository owner."""
        return self.github_info.get("owner", "")

    @property
    def git_commit_url(self) -> str:
        """URL to the GitHub commit that generated this data."""
        return self.github_info.get("commitURL", "")

    @property
    def git_commit_message(self) -> str:
        """Commit message from the code that generated this data."""
        return self.github_info.get("lastCommitMsg", "")

    @property
    def study_data(self) -> list[dict[str, Any]]:
        """Trial-by-trial study data array."""
        return self._data.get("studyData", [])

    @property
    def trial_count(self) -> int:
        """Number of trials recorded."""
        return self._data.get("trialNum", len(self.study_data))

    @property
    def browser_data(self) -> list[dict[str, Any]]:
        """Browser events (resize, blur, focus, etc.)."""
        return self._data.get("browserData", [])

    @property
    def route_order(self) -> list[dict[str, Any]]:
        """Order of route visits during the experiment."""
        return self._data.get("routeOrder", [])

    @property
    def start_time(self) -> int | None:
        """Start timestamp (epoch milliseconds)."""
        return self._data.get("starttime")

    @property
    def start_time_local(self) -> str | None:
        """Start time as local ISO string."""
        return self._data.get("starttimeLocal")

    @property
    def end_time(self) -> int | None:
        """End timestamp (epoch milliseconds)."""
        return self._data.get("endtime")

    @property
    def end_time_local(self) -> str | None:
        """End time as local ISO string."""
        return self._data.get("endtimeLocal")

    @property
    def timezone(self) -> str:
        """User's timezone (e.g., 'America/New_York')."""
        return self._data.get("userTimezone", "")

    def get(self, key: str, default: Any = None) -> Any:
        """Get an arbitrary field from the raw data."""
        return self._data.get(key, default)

    def get_page_data(self, page_name: str) -> dict[str, Any] | None:
        """Get data for a specific page/route.

        Args:
            page_name: The route name (without 'pageData_' prefix).

        Returns:
            The page data dictionary, or None if not found.
        """
        key = f"pageData_{page_name}"
        return self._data.get(key)

    def get_all_page_data(self) -> dict[str, Any]:
        """Get all pageData_* fields."""
        return {k: v for k, v in self._data.items() if k.startswith("pageData_")}

    def study_data_to_polars(self) -> pl.DataFrame:
        """Convert study_data to a Polars DataFrame.

        Returns:
            DataFrame with one row per trial. Returns empty DataFrame
            if no study data exists.
        """
        if not self.study_data:
            return pl.DataFrame()
        return pl.DataFrame(self.study_data)

    @property
    def raw_data(self) -> dict[str, Any]:
        """Access the underlying raw data dictionary."""
        return self._data

    def route_order_summary(self) -> str:
        """Get a text summary of routes visited with time spent.

        A line marked (reload) is the same page as the line above it: a page
        reload, or a return from a page that is not recorded in routeOrder
        (see page_visits()).
        """
        routes = self.route_order
        if not routes:
            return "No route data available"

        lines = ["Route Order:"]
        total_ms = 0
        for i, r in enumerate(routes):
            route_name = r.get("route", "unknown")
            time_delta_ms = r.get("timeDelta") or 0
            time_delta_sec = time_delta_ms / 1000
            total_ms += time_delta_ms

            if time_delta_sec >= 60:
                minutes = int(time_delta_sec // 60)
                seconds = time_delta_sec % 60
                time_str = f"{minutes}m {seconds:.1f}s"
            else:
                time_str = f"{time_delta_sec:.1f}s"

            reloaded = i > 0 and routes[i - 1].get("route") == route_name
            mark = "  (reload)" if reloaded else ""
            lines.append(f"  {i + 1:2}. {route_name:<25} {time_str:>10}{mark}")

        total_sec = total_ms / 1000
        if total_sec >= 60:
            total_min = int(total_sec // 60)
            total_remainder = total_sec % 60
            total_str = f"{total_min}m {total_remainder:.1f}s"
        else:
            total_str = f"{total_sec:.1f}s"
        lines.append(f"  {'Total:':<28} {total_str:>10}")

        return "\n".join(lines)

    def plot_route_order(
        self,
        ax: Any = None,
        line_color: str = "#3b82f6",
        node_color: str = "#3b82f6",
        show_time_labels: bool = True,
        title: str | None = None,
        mode: str | None = None,
    ) -> Any:
        """Plot a subway-style timeline of routes visited.

        Args:
            ax: Matplotlib axes to plot on. If None, creates new figure.
            line_color: Color for the subway line.
            node_color: Color for the node circles.
            show_time_labels: Whether to show time duration labels.
            title: Optional title. No title shown by default.
            mode: Color mode - "light", "dark", or None to auto-detect.

        Returns:
            Matplotlib Axes object.
        """
        import matplotlib.pyplot as plt

        from .plotting import get_theme_colors

        routes = self.route_order
        if not routes:
            if ax is None:
                _, ax = plt.subplots(figsize=(6, 4))
            ax.text(0.5, 0.5, "No route data available",
                    ha="center", va="center", transform=ax.transAxes)
            ax.set_xlim(0, 1)
            ax.set_ylim(0, 1)
            ax.axis("off")
            return ax

        n_routes = len(routes)
        theme_colors = get_theme_colors(mode)
        text_color = theme_colors["text_color"]
        muted_color = theme_colors["muted_color"]
        node_fill = theme_colors["node_fill"]

        if ax is None:
            height = max(2, n_routes * 0.35 + 0.5)
            fig, ax = plt.subplots(figsize=(6, height))
            fig.patch.set_alpha(0)
        ax.set_facecolor("none")

        x_line = 0.15
        x_text = 0.22
        y_top = 0.92
        y_bottom = 0.08
        node_size = 120

        if n_routes == 1:
            y_positions = [0.5]
        else:
            y_positions = [
                y_top - i * (y_top - y_bottom) / (n_routes - 1)
                for i in range(n_routes)
            ]

        has_timing = any(
            r.get("timeDelta") is not None and r.get("timeDelta", 0) > 0
            for r in routes
        )

        ax.plot(
            [x_line, x_line],
            [y_positions[0], y_positions[-1]],
            color=line_color, linewidth=2, solid_capstyle="round", zorder=1,
        )

        for i, (route, y_pos) in enumerate(zip(routes, y_positions)):
            route_name = route.get("route", "unknown")
            time_delta = route.get("timeDelta")
            is_first = i == 0
            is_last = i == n_routes - 1 and (time_delta is None or time_delta == 0)

            if is_first or is_last:
                ax.scatter([x_line], [y_pos], s=node_size, c=node_color,
                           edgecolors=node_color, linewidths=2, zorder=3)
                if is_first:
                    ax.scatter([x_line], [y_pos], s=node_size * 0.15,
                               c="white", edgecolors="white", zorder=4)
            else:
                ax.scatter([x_line], [y_pos], s=node_size, c=node_fill,
                           edgecolors=node_color, linewidths=2, zorder=3)

            ax.text(x_text, y_pos, route_name, fontsize=10, fontweight="medium",
                    va="center", ha="left", color=text_color)

            if show_time_labels and has_timing:
                if time_delta is not None and time_delta > 0:
                    time_str = self._format_time_delta(time_delta)
                elif is_last:
                    time_str = "current"
                else:
                    time_str = ""
                if time_str:
                    ax.text(x_text, y_pos - 0.018, time_str, fontsize=8,
                            va="top", ha="left", color=muted_color)

        ax.set_xlim(0, 1)
        ax.set_ylim(0, 1)
        ax.axis("off")

        if title is not None:
            ax.set_title(title, fontsize=11, fontweight="bold", loc="left",
                         pad=10, color=text_color)

        plt.tight_layout()
        return ax

    def _format_time_delta(self, delta_ms: int | float) -> str:
        """Format a time delta in milliseconds for display."""
        if delta_ms < 1000:
            return f"{int(delta_ms)}ms"
        elif delta_ms < 60000:
            return f"{delta_ms / 1000:.1f}s"
        else:
            return f"{delta_ms / 60000:.1f}m"

    def __repr__(self) -> str:
        """String representation of the participant."""
        status = "complete" if self.is_complete else "incomplete"
        if self.withdrawn:
            status = "withdrawn"
        return f"Participant(id={self.id!r}, status={status}, trials={self.trial_count})"
