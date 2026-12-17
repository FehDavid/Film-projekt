import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movieSeriesKey } from '../../shared/movie-series.js'

function key(title: string, imdbId?: string) {
  return movieSeriesKey({ title, id: 'local-id', imdbId })
}

function assertFamily(...titles: string[]) {
  const expected = key(titles[0])
  assert.ok(expected, titles[0])
  for (const title of titles.slice(1)) assert.equal(key(title), expected, title)
}

test('groups numbered parts, subtitle variants and localized titles', () => {
  assertFamily('Fűrész', ' FŰRÉSZ   II. ', 'Fűrész 3D', 'Saw X', 'Spirál: Fűrész hagyatéka')
  assertFamily('A galaxis őrzői', 'A galaxis őrzői vol. 2.', 'A galaxis őrzői: 3. rész')
  assertFamily('A Gyűrűk Ura: A két torony', 'A Gyűrűk Ura – A rohírok háborúja', 'The Lord of the Rings: The Return of the King')
  assertFamily('A keresztapa', 'A keresztapa II.', 'The Godfather Part III')
  assertFamily('Jurassic Park', 'Az elveszett világ: Jurassic Park', 'Jurassic World: Bukott birodalom')
  assertFamily('Harry Potter és a bölcsek köve', 'Harry Potter és a Halál ereklyéi – 2. rész')
  assertFamily('A nyolcadik utas: a Halál', 'A végső megoldás: Halál', 'Alien 4. – Feltámad a Halál')
  assertFamily('Halálos iramban', 'Halálosabb iramban', 'Halálos iramban 10.')
  assertFamily('Vissza a jövőbe', 'Back to the Future Part II', 'Vissza a jövőbe III.')
  assertFamily('Fiktív kaland 2.', 'Fiktív kaland 3. – Új történet')
  assertFamily('A próba II.', 'A próba III.')
})

test('recognizes Hungarian franchise titles that changed between installments', () => {
  assertFamily('Halloween – A rémület éjszakája', 'H20 – Halloween húsz évvel később',
    'Halloween 2.', 'Gyilkos Halloween', 'A Halloween véget ér')
  assertFamily('Drágán add az életed!', 'Még drágább az életed', 'Die Hard – Az élet mindig drága',
    'Die Hard 4.0 – Legdrágább az életed', 'Die Hard – Drágább, mint az életed')
  assertFamily('Ocean’s Eleven – Tripla vagy semmi', "Ocean's Twelve – Eggyel nő a tét",
    'Ocean’s Thirteen – A játszma folytatódik', 'Ocean’s 8 – Az évszázad átverése')
  assertFamily('Gyilkos bábok 2.', 'Gyilkos bábok 5.', 'Puppet Master: The Legacy')
  assertFamily('A kocka', 'Kocka 2. – Hiperkocka', 'Kocka 3.')
  assertFamily('Gyerekjáték 2.', 'Chucky ivadéka', 'Chucky átka', 'Chucky kultusza')
  assertFamily('A bűn éjszakája', 'A megtisztulás éjszakája: A sziget', 'Megtisztulás éjjel-nappal')
  assertFamily('Tőrbe ejtve', 'Tőrbe ejtve – Az üveghagyma', 'Ébredj fel, halott ember')
  assertFamily('Step Up', 'Streetdance – Step Up 2.', 'Step Up 3D', 'Step Up: All In')
  assertFamily('Szerelmes hangjegyek', 'Szerelmes hangjegyek 2.', 'High School Musical 3.: Végzősök')
  assertFamily('Star Trek VI.: A nem ismert tartomány', 'Sötétségben – Star Trek')
  assertFamily('Casino Royale', 'A Quantum csendje', 'Skyfall', 'Spectre – A Fantom visszatér')
  assertFamily('A bárányok hallgatnak', 'Hannibal', 'A vörös sárkány', 'Hannibal ébredése')
  assertFamily('Fantasztikus Négyes', 'A Fantasztikus Négyes és az Ezüst Utazó', 'A Fantasztikus 4-es: Első lépések')
  assertFamily('A Lármás család: A film', 'Egy igazi Lármás Halloween', 'Karácsony a Lármás házban')
  assertFamily('Happy Halloween, Scooby-Doo!', 'Scooby-Doo és a vámpír legendája')
  assertFamily('Ragadozó 2.', 'Predator – A ragadozó', 'Predatorː Gyilkosok gyilkosa')
})

test('ignores ordinary titles, shared words, ambiguous subtitles and bare numbers', () => {
  for (const title of [
    'Fedőneve: Donnie Brasco', 'Fedőneve: Pipő', 'A végső megoldás: szerelem',
    'Apollo 11', 'Apollo 18', 'Movie 1', 'Movie 2', 'Bársony körfűrész', 'Mátrixok',
    'Mielőtt leszáll az éj', 'Solo – A tökéletes fegyver', 'Az ötödik elem', 'A. I. – Mesterséges értelem',
    'Szörnyen boldog Halloween', 'Tarzan golyói', 'Ragadozó madarak', 'The Circle – A kör',
  ]) assert.equal(key(title), undefined, title)
  assert.notEqual(key('A Gyűrűk Ura: A két torony'), key('A hobbit: Váratlan utazás'))
  assert.notEqual(key('X-Men 2.'), key('Pókember 2.'))
})

test('checks known homonyms by IMDb ID, including catalogs using IMDb as the movie ID', () => {
  assert.ok(key('Bosszúállók', 'tt0848228'))
  assert.equal(key('Bosszúállók', 'tt0118661'), undefined)
  assert.equal(movieSeriesKey({ id: 'tt0118661', title: 'Bosszúállók' }), undefined)
  assert.equal(key('A kaptár', 'tt35538033'), undefined)
  assert.ok(key('A kaptár', 'tt0120804'))
  assert.equal(key('Lovagok háborúja', 'tt0119947'), undefined)
  assert.equal(key('Préda', 'tt8364368'), undefined)
  assert.equal(key('Ragadozók', 'tt0116409'), undefined)
  assert.equal(key('Préda', 'tt11866324'), key('Ragadozó 2.'))
  assert.equal(key('Ragadozók', 'tt1424381'), key('Ragadozó 2.'))
  assert.equal(key('Farkas', 'tt0111742'), undefined)
  assert.equal(key('Farkas', 'tt1430132'), key('X-Men kezdetek: Farkas'))
  assert.equal(key('X', 'tt13560574'), key('Pearl', 'tt18925334'))
  assert.equal(key('MaXXXine', 'tt22048412'), key('Pearl', 'tt18925334'))
  assert.ok(key('X', 'tt13560574'))
})
