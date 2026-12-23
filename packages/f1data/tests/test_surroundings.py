import numpy as np

from f1data.surroundings_build import clipped, lay_over, sea, thin, whole_coast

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
