"""Dùng chung cho test hợp đồng và test route SSE."""

import json


def key_paths(obj: object, prefix: str = "") -> set[str]:
    if isinstance(obj, dict):
        paths: set[str] = set()
        for key, value in obj.items():
            here = f"{prefix}.{key}" if prefix else key
            paths.add(here)
            paths |= key_paths(value, here)
        return paths
    if isinstance(obj, list):
        return key_paths(obj[0], f"{prefix}[]") if obj else set()
    return set()


def parse_sse(raw: str) -> list[tuple[str, dict]]:
    """Tách khung theo đoạn "Khung SSE" của K6: bỏ dòng chú thích, một dấu cách sau `:`."""
    frames: list[tuple[str, dict]] = []
    event, data = "message", []
    for line in [*raw.replace("\r\n", "\n").split("\n"), ""]:
        if line == "":
            if data:
                frames.append((event, json.loads("\n".join(data))))
            event, data = "message", []
        elif line.startswith(":"):
            continue
        else:
            name, _, value = line.partition(":")
            value = value.removeprefix(" ")
            if name == "event":
                event = value
            elif name == "data":
                data.append(value)
    return frames
