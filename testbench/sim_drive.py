#!/usr/bin/env python3
"""Drive the PicoECG-Sim from the command line (acceptance tests without the GUI).

Same serial protocol as the course tool app-cli-simulateur.py:
'S' -> 's' stop, 'L' -> 'l' then 3600 uint16 little-endian + checksum -> '+' load,
'R' -> 'r' run. 9600 baud.

By default "play" stops the output before loading, as the course tools do: the output is flat
for ~7.5 s during the transfer (7,200 bytes at 9600 baud), which the holter reports as signal
lost. --seamless loads while the previous signal keeps playing (the Pico firmware receives into
a second buffer); on 2026-12-15 the Pico stopped answering commands after seven consecutive
seamless loads (playback continued, a power cycle was needed), so use it with care.

Usage:
    python sim_drive.py --port COM4 play signals/ecg_150bpm.csv   # stop, load, run
    python sim_drive.py --port COM4 stop                          # flat output
Needs pyserial (already in the simulator GUI requirements).
"""
import argparse
import csv
import struct
import sys

import serial


def expect(ser, cmd: bytes, ack: bytes) -> None:
    ser.write(cmd)
    r = ser.read(1)
    if r != ack:
        sys.exit(f"command {cmd!r}: expected {ack!r}, got {r!r}")


def load(path: str) -> bytes:
    with open(path, newline="") as f:
        values = [int(row[0]) for row in csv.reader(f) if row and row[0].strip().lstrip("-").isdigit()]
    if len(values) != 3600:
        sys.exit(f"{path}: {len(values)} values, 3600 expected")
    return b"".join(struct.pack("<H", v) for v in values)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", default="COM4")
    ap.add_argument("action", choices=["play", "stop", "run"])
    ap.add_argument("csv", nargs="?")
    ap.add_argument("--seamless", action="store_true", help="load without stopping the output first")
    a = ap.parse_args()
    with serial.Serial(a.port, 9600, timeout=10) as ser:
        if a.action == "stop" or not a.seamless:
            expect(ser, b"S", b"s")
        if a.action == "play":
            data = load(a.csv)
            expect(ser, b"L", b"l")
            ser.write(data)
            expect(ser, bytes([(256 - sum(data) % 256) & 0xFF]), b"+")
        if a.action in ("play", "run"):
            expect(ser, b"R", b"r")
    print(f"{a.action} {a.csv or ''}: ok")


if __name__ == "__main__":
    main()
