package auth

import (
	"strings"
	"testing"
)

func TestHashAndVerify(t *testing.T) {
	h, err := hashPassword("correct horse battery staple", current)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$v=19$m=65536,t=3,p=1$") {
		t.Fatalf("unexpected hash format %q", h)
	}
	if strings.Contains(h, "correct horse") {
		t.Fatal("hash contains the password")
	}
	ok, outdated, err := verifyPassword("correct horse battery staple", h)
	if err != nil || !ok || outdated {
		t.Fatalf("right password: ok=%v outdated=%v err=%v", ok, outdated, err)
	}
	if ok, _, _ := verifyPassword("correct horse battery stapl", h); ok {
		t.Fatal("wrong password accepted")
	}
	h2, _ := hashPassword("correct horse battery staple", current)
	if h == h2 {
		t.Fatal("same password gave the same hash: salt not random")
	}
}

func TestOutdatedHashIsReported(t *testing.T) {
	weak := params{memory: 19 * 1024, time: 2, threads: 1, keyLen: 32, saltLen: 16}
	h, err := hashPassword("correct horse battery staple", weak)
	if err != nil {
		t.Fatal(err)
	}
	ok, outdated, err := verifyPassword("correct horse battery staple", h)
	if err != nil || !ok || !outdated {
		t.Fatalf("ok=%v outdated=%v err=%v", ok, outdated, err)
	}
}

func TestMalformedHashes(t *testing.T) {
	for _, h := range []string{"", "plain", "$argon2i$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA", "$argon2id$v=18$m=1,t=1,p=1$c2FsdA$aGFzaA",
		"$argon2id$v=19$m=x,t=1,p=1$c2FsdA$aGFzaA", "$argon2id$v=19$m=1,t=1,p=1$!!$aGFzaA", "$argon2id$v=19$m=1,t=1,p=1$c2FsdA$"} {
		if ok, _, err := verifyPassword("anything", h); ok || err == nil {
			t.Errorf("%q: ok=%v err=%v", h, ok, err)
		}
	}
}

func TestPasswordRules(t *testing.T) {
	cases := []struct {
		pw   string
		good bool
	}{
		{"short1!", false},
		{"aaaaaaaaaaaaaaaa", false},
		{"abababababababab", false},
		{"my max.verstappen pass", false}, // contains the email's local part
		{"ilovelewishamilton44", false},   // contains the display name
		{"tab\there in password", false},
		{strings.Repeat("abcdefgh", 40), false}, // > 256 bytes
		{"monza temple of speed", true},
		{"ÉauRouge🏎️Raidillon", true},
	}
	for _, c := range cases {
		err := checkPassword(c.pw, "max.verstappen@example.com", "Lewis Hamilton")
		if (err == nil) != c.good {
			t.Errorf("%q: err=%v, want good=%v", c.pw, err, c.good)
		}
	}
}

func TestEmailRules(t *testing.T) {
	for e, good := range map[string]bool{
		"a@example.com":                    true,
		" A.B@Example.com ":                true,
		"no-at-sign":                       false,
		"Name <a@example.com>":             false,
		"a b@example.com":                  false,
		"":                                 false,
		strings.Repeat("a", 250) + "@x.io": false,
	} {
		if (checkEmail(e) == nil) != good {
			t.Errorf("%q: want good=%v", e, good)
		}
	}
	if normalizeEmail(" A.B@Example.COM ") != "a.b@example.com" {
		t.Fatal("normalize")
	}
}
