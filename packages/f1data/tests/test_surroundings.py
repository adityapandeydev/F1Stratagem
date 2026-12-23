import numpy as np

from f1data.surroundings_build import calm_line, clipped, lay_over, normals, radius, rounded, sea, thin, whole_coast

LO, HI = np.array([0.0, 0.0]), np.array([400.0, 400.0])


def area(ring):
    x, y = ring[:, 0], ring[:, 1]
    return abs(np.sum(x[:-1] * y[1:] - x[1:] * y[:-1])) / 2


def test_clipped_cuts_a_shape_at_the_box():
    ring = np.array([[-100, -100], [200, -100], [200, 200], [-100, 200], [-100, -100]], float)
    cut = clipped(ring, LO, HI)
    assert (cut[0] == cut[-1]).all()
    assert area(cut) == 200 * 200


def test_clipped_drops_what_lies_outside_and_keeps_what_lies_inside():
    ring = np.array([[10, 10], [20, 10], [20, 20], [10, 10]], float)
    assert (clipped(ring, LO, HI) == ring).all()
    assert len(clipped(ring - 1000, LO, HI)) == 0


def test_sea_lies_to_the_right_of_the_coast_even_where_the_coast_ends_early():
    # northwards along x = 200: the water is in the east
    _, wet = sea([np.array([[200, 50], [200, 350]], float)], LO, HI)
    assert wet(np.array([[300.0, 200.0], [100.0, 200.0]])).tolist() == [True, False]


def test_coast_goes_on_along_the_water_it_belongs_to():
    coast, more, other = [(0, 0), (0, 1)], [(0, 1), (0, 2)], [(5, 5), (5, 6)]
    lake = {"type": "relation", "tags": {"natural": "water"}, "members": [
        {"type": "way", "role": "outer", "geometry": [{"lon": x, "lat": y} for x, y in w]} for w in (more, other)]}
    assert whole_coast([lake], [({"natural": "coastline"}, coast)]) == [coast, more]
    assert whole_coast([lake], []) == []


def test_lay_over_finds_turn_and_shift():
    a = np.linspace(0, 2 * np.pi, 200, endpoint=False)
    line = np.c_[300 * np.cos(a) + 60 * np.cos(2 * a), 120 * np.sin(a) + 40 * np.cos(3 * a)]
    turned = (line @ [1, 1j]) * np.exp(0.7j) + (50 - 20j)
    miss, turn, shift = lay_over(line, np.c_[turned.real, turned.imag])
    assert miss < 2
    assert abs(turn - np.exp(0.7j)) < 0.02 and abs(shift - (50 - 20j)) < 3


def test_thin_keeps_corners_only():
    assert len(thin(np.array([[0, 0], [5, 0.01], [10, 0], [10, 10]], float), 0.5)) == 3


def hairpin(r, straight=200, step=5.0):
    """A closed track of two straights and two half circles of radius r."""
    s = np.arange(0, 2 * straight + 2 * np.pi * r - step / 2, step)
    out = []
    for d in s:
        if d < straight:
            out.append((d, 0))
        elif d < straight + np.pi * r:
            a = (d - straight) / r - np.pi / 2
            out.append((straight + r * np.cos(a), r + r * np.sin(a)))
        elif d < 2 * straight + np.pi * r:
            out.append((2 * straight + np.pi * r - d, 2 * r))
        else:
            a = (d - 2 * straight - np.pi * r) / r + np.pi / 2
            out.append((r * np.cos(a), r + r * np.sin(a)))
    return np.array(out, float)


def test_the_cars_line_stays_on_the_road_and_never_turns_on_the_spot():
    road = hairpin(12)
    room = np.full(len(road), 4.0)
    line = calm_line(road, room)
    assert (np.abs(line) <= room + 1e-6).all()
    assert radius(road + normals(road) * line[:, None]).min() > 9


def test_a_bend_no_road_has_is_rounded_and_the_rest_stays():
    road = hairpin(12)
    assert (rounded(road, np.full(len(road), 10.0)) == road).all()
    # a corner of ninety degrees between straights
    side = np.arange(0, 200, 5.0)
    square = np.vstack([np.c_[side, side * 0], np.c_[side * 0 + 200, side], np.c_[200 - side, side * 0 + 200], np.c_[side * 0, 200 - side]])
    out = rounded(square, np.full(len(square), 10.0))
    assert radius(square).min() < 4 and radius(out).min() > 5
    assert np.hypot(*(out - square).T)[15:25].max() < 0.01
