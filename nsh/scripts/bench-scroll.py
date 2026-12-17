"""Posts pixel scroll-wheel events at a screen point inside the Tart VM.

usage: python3 bench-scroll.py <x> <y> <pixels-per-event> <events-per-second> <seconds>

A negative pixel count scrolls down (content moves up), as a trackpad does.
Both apps get exactly the same event stream.
"""

import ctypes
import ctypes.util
import sys
import time

cg = ctypes.cdll.LoadLibrary(ctypes.util.find_library("CoreGraphics"))
cf = ctypes.cdll.LoadLibrary(ctypes.util.find_library("CoreFoundation"))


class Point(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
cg.CGEventCreateMouseEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, Point, ctypes.c_uint32]
cg.CGEventCreateScrollWheelEvent2.restype = ctypes.c_void_p
cg.CGEventCreateScrollWheelEvent2.argtypes = [
    ctypes.c_void_p,
    ctypes.c_uint32,
    ctypes.c_uint32,
    ctypes.c_int32,
    ctypes.c_int32,
    ctypes.c_int32,
]
cg.CGEventSetLocation.argtypes = [ctypes.c_void_p, Point]
cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
cf.CFRelease.argtypes = [ctypes.c_void_p]

HID = 0
MOUSE_MOVED = 5
PIXEL_UNITS = 0


def main():
    x, y, pixels, rate, seconds = (float(value) for value in sys.argv[1:6])
    point = Point(x, y)
    move = cg.CGEventCreateMouseEvent(None, MOUSE_MOVED, point, 0)
    cg.CGEventPost(HID, move)
    cf.CFRelease(move)
    interval = 1 / rate
    start = time.time()
    count = 0
    while time.time() - start < seconds:
        event = cg.CGEventCreateScrollWheelEvent2(None, PIXEL_UNITS, 1, int(pixels), 0, 0)
        cg.CGEventSetLocation(event, point)
        cg.CGEventPost(HID, event)
        cf.CFRelease(event)
        count += 1
        time.sleep(max(0.0, start + count * interval - time.time()))


if __name__ == "__main__":
    main()
