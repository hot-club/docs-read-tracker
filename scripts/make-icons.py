"""Generate the extension icons (blue rounded square + white check) without dependencies."""
import struct, sys, zlib
from pathlib import Path

def png(path, size):
    ss = 4  # supersampling for anti-aliasing
    n = size * ss
    r = n * 0.22
    # Check mark polyline (in unit coordinates) and stroke width.
    pts = [(0.27, 0.53), (0.44, 0.69), (0.74, 0.35)]
    width = 0.11
    def seg_dist(px, py, a, b):
        ax, ay = a; bx, by = b
        dx, dy = bx - ax, by - ay
        t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
        cx, cy = ax + t * dx, ay + t * dy
        return ((px - cx) ** 2 + (py - cy) ** 2) ** 0.5
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    X = x * ss + sx + 0.5; Y = y * ss + sy + 0.5
                    qx = min(X, n - X); qy = min(Y, n - Y)
                    inside = not (qx < r and qy < r and (r - qx) ** 2 + (r - qy) ** 2 > r * r)
                    if not inside:
                        continue
                    u, v = X / n, Y / n
                    d = min(seg_dist(u, v, pts[0], pts[1]), seg_dist(u, v, pts[1], pts[2]))
                    c = (255, 255, 255) if d < width / 2 else (31, 95, 214)
                    acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; acc[3] += 255
            k = ss * ss
            a = acc[3] // k
            if a:
                cov = acc[3] / 255
                row += bytes([int(acc[0] / cov), int(acc[1] / cov), int(acc[2] / cov), a])
            else:
                row += bytes(4)
        rows.append(bytes(row))
    raw = zlib.compress(b''.join(rows), 9)
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    data = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)) \
        + chunk(b'IDAT', raw) + chunk(b'IEND', b'')
    Path(path).write_bytes(data)

out = Path(sys.argv[1])
for s in (16, 32, 48, 128):
    png(out / f'icon-{s}.png', s)
print('icons written to', out)
