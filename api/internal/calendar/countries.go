package calendar

import "strings"

// countryCodes: the three-letter code charts show for a country, as the schedule feed
// names countries. Two races in one country share it (2020: GBR, GBR).
var countryCodes = map[string]string{
	"argentina": "ARG", "australia": "AUS", "austria": "AUT", "azerbaijan": "AZE", "bahrain": "BHR",
	"belgium": "BEL", "brazil": "BRA", "canada": "CAN", "china": "CHN", "france": "FRA", "germany": "GER",
	"hungary": "HUN", "india": "IND", "italy": "ITA", "japan": "JPN", "korea": "KOR", "south korea": "KOR",
	"malaysia": "MYS", "mexico": "MEX", "monaco": "MON", "morocco": "MAR", "netherlands": "NED",
	"portugal": "POR", "qatar": "QAT", "russia": "RUS", "saudi arabia": "SAU", "singapore": "SGP",
	"south africa": "RSA", "spain": "ESP", "sweden": "SWE", "switzerland": "SUI", "turkey": "TUR",
	"uae": "UAE", "united arab emirates": "UAE", "uk": "GBR", "united kingdom": "GBR", "usa": "USA",
	"united states": "USA", "vietnam": "VNM", "thailand": "THA", "rwanda": "RWA", "finland": "FIN",
	"indonesia": "INA", "colombia": "COL", "chile": "CHI", "egypt": "EGY", "kenya": "KEN",
}

// countryCode is the country's code; for a country not in the table, its first three
// letters (the check's summary lists these for review).
func countryCode(country string) (string, bool) {
	c := strings.ToLower(strings.TrimSpace(country))
	if code, ok := countryCodes[c]; ok {
		return code, true
	}
	letters := strings.ToUpper(strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' {
			return r
		}
		return -1
	}, country))
	if len(letters) > 3 {
		letters = letters[:3]
	}
	return letters, false
}
