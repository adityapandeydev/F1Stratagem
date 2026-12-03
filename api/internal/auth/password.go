package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/crypto/argon2"
)

// Argon2id cost: 64 MiB of memory and 3 passes (above the OWASP minimum of 19 MiB and
// 2 passes); about a few hundred milliseconds per check on this PC. Stored with every
// hash, so raising them later keeps old hashes valid (they are upgraded at login).
type params struct {
	memory  uint32 // KiB
	time    uint32
	threads uint8
	keyLen  uint32
	saltLen uint32
}

var current = params{memory: 64 * 1024, time: 3, threads: 1, keyLen: 32, saltLen: 16}

const (
	minPasswordRunes = 12
	maxPasswordBytes = 256
)

// hashPassword returns the PHC string $argon2id$v=19$m=..,t=..,p=..$salt$hash.
func hashPassword(password string, p params) (string, error) {
	salt := make([]byte, p.saltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key := argon2.IDKey([]byte(password), salt, p.time, p.memory, p.threads, p.keyLen)
	b64 := base64.RawStdEncoding
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version, p.memory, p.time, p.threads, b64.EncodeToString(salt), b64.EncodeToString(key)), nil
}

var errBadHash = errors.New("stored password hash is malformed")

// verifyPassword checks password against a stored PHC string in constant time. The
// second result says whether the hash used weaker parameters than the current ones.
func verifyPassword(password, encoded string) (ok bool, outdated bool, err error) {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false, false, errBadHash
	}
	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false, false, errBadHash
	}
	var p params
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &p.memory, &p.time, &p.threads); err != nil {
		return false, false, errBadHash
	}
	b64 := base64.RawStdEncoding
	salt, err := b64.DecodeString(parts[4])
	if err != nil {
		return false, false, errBadHash
	}
	want, err := b64.DecodeString(parts[5])
	if err != nil || len(want) == 0 {
		return false, false, errBadHash
	}
	got := argon2.IDKey([]byte(password), salt, p.time, p.memory, p.threads, uint32(len(want)))
	ok = subtle.ConstantTimeCompare(got, want) == 1
	outdated = p.memory < current.memory || p.time < current.time
	return ok, outdated, nil
}

// checkPassword enforces the password rules; the message is shown to the user.
func checkPassword(password, email, displayName string) error {
	if !utf8.ValidString(password) {
		return errors.New("the password contains invalid characters")
	}
	if utf8.RuneCountInString(password) < minPasswordRunes {
		return fmt.Errorf("the password must have at least %d characters", minPasswordRunes)
	}
	if len(password) > maxPasswordBytes {
		return fmt.Errorf("the password must have at most %d bytes", maxPasswordBytes)
	}
	for _, r := range password {
		if unicode.IsControl(r) {
			return errors.New("the password contains invalid characters")
		}
	}
	distinct := map[rune]bool{}
	for _, r := range strings.ToLower(password) {
		distinct[r] = true
	}
	if len(distinct) < 5 {
		return errors.New("the password is too repetitive")
	}
	lower := strings.ToLower(password)
	local, _, _ := strings.Cut(strings.ToLower(email), "@")
	if len(local) >= 4 && strings.Contains(lower, local) {
		return errors.New("the password must not contain your email address")
	}
	name := strings.ToLower(strings.Join(strings.Fields(displayName), ""))
	if utf8.RuneCountInString(name) >= 4 && strings.Contains(strings.Join(strings.Fields(lower), ""), name) {
		return errors.New("the password must not contain your name")
	}
	return nil
}
