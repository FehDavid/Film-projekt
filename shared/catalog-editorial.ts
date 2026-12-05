import type { Genre } from '../src/movie-types.js'

export interface CatalogOverride {
  title?: string
  year?: number
  duration?: number
  genres?: Genre[]
  synopsis?: string
  source: string
}

export const catalogNonFeatureIds: ReadonlySet<string> = new Set([
  'tt0158874', // Queen: Live at Wembley Stadium, concert recording
  'tt0250573', // Die Manns – Ein Jahrhundertroman, miniseries
  'tt0279077', // FLCL, series
  'tt0366707', // Led Zeppelin DVD, concert compilation
  'tt0369838', // Pompeii: The Last Day, BBC factual special
  'tt0403950', // Colosseum: Rome’s Arena of Death, BBC factual programme
  'tt0420737', // Lichtspielhaus, music video compilation
  'tt1189312', // Boku no Pico, short
  'tt1210018', // Die Wölfe, miniseries
  'tt15318872', // Marvel Studios’ Werewolf by Night, special
  'tt16116174', // Harry Potter 20th Anniversary: Return to Hogwarts, retrospective special
  'tt1783069', // The Truth According to Wikipedia, VPRO Tegenlicht episode
  'tt4238364', // Me at the Zoo, 19-second web video
  'tt4661600', // Sanjay’s Super Team, short
  'tt9573980', // Leaving Neverland, originally a two-part broadcast
])

export const catalogHybridIds: ReadonlySet<string> = new Set([
  'tt0117705', // Space Jam
  'tt0344854', // Arthur and the Invisibles
  'tt0356634', // Garfield: The Movie
  'tt0455499', // Garfield: A Tail of Two Kitties
  'tt2967856', // Another Day of Life
  'tt2974918', // Alvin and the Chipmunks: The Road Chip
  'tt3554046', // Space Jam: A New Legacy
  'tt3794354', // Sonic the Hedgehog
  'tt4823776', // The SpongeBob Movie: Sponge on the Run
  'tt5117670', // Peter Rabbit
  'tt5884052', // Detective Pikachu
  'tt12412888', // Sonic the Hedgehog 2
  'tt18259086', // Sonic the Hedgehog 3
])

export const catalogOverrides: Readonly<Record<string, CatalogOverride>> = {
  tt0099371: {
    genres: ['action', 'drama'],
    source: 'https://www.paramount.com/movies/days-of-thunder',
  },
  tt0099726: {
    genres: ['drama'],
    source: 'https://catalog.afi.com/Film/58533-HAMLET',
  },
  tt0104850: {
    genres: ['comedy', 'scifi', 'romance'],
    source: 'https://www.swank.com/correctional/details/13223-memoirs-of-an-invisible-man',
  },
  tt0112681: {
    genres: ['crime', 'drama'],
    source: 'https://www.paleycenter.org/collection/item?item=T%3A43652',
  },
  tt0114287: {
    genres: ['adventure', 'drama'],
    source: 'https://catalog.afi.com/Film/60076-ROB-ROY',
  },
  tt0115472: {
    genres: ['adventure', 'drama', 'fantasy'],
    source: 'https://www.multicom.tv/wp-content/uploads/2016/11/Multicom_Catalog_2016.pdf#page=9',
  },
  tt0117631: {
    genres: ['drama'],
    source: 'https://www.screenaustralia.gov.au/screen-guide/shine-4645/',
  },
  tt0120587: {
    year: 1998,
    source: 'https://www.dreamworks.com/movies/antz',
  },
  tt0120667: {
    duration: 106, // The Australian theatrical release.
    source: 'https://www.classification.gov.au/titles/fantastic-4-4',
  },
  tt0169102: {
    genres: ['adventure', 'drama', 'romance'],
    source: 'https://www.netflix.com/title/60020906',
  },
  tt0175142: {
    genres: ['horror', 'comedy'],
    source: 'https://www.peacocktv.com/watch-online/movies/scary-movie/5171f94d-a861-3a22-98d0-24a127d2f6c8',
  },
  tt0190641: {
    duration: 75, // The Japanese feature presented at the Tokyo International Film Festival.
    source: 'https://2020.tiff-jp.net/img/lineup/guide/2020_TIFF_GUIDE.pdf#page=14',
  },
  tt0199753: {
    genres: ['scifi', 'action'],
    source: 'https://tv.apple.com/us/movie/red-planet/umc.cmc.799gyrax2ux0955kmp0uhv06',
  },
  tt0226923: {
    duration: 65,
    source: 'https://www.worldradiohistory.com/Archive-All-Music/Billboard/90s/1992/Billboard-1992-05-23.pdf#page=95',
  },
  tt0230838: {
    duration: 118,
    synopsis: 'A munkamániás Nelson egy jogosítványvizsgán ismeri meg a szabad szellemű Sarát. A nő azt javasolja, hogy töltsenek együtt egy hónapot, és november végén váljanak el útjaik.',
    source: 'https://www.swank.com/parks-recreation/details/18900-sweet-november',
  },
  tt0324216: {
    duration: 98,
    source: 'https://www.bbfc.co.uk/release/the-texas-chainsaw-massacre-q29sbgvjdglvbjpwwc0znjqwmji',
  },
  tt0363988: {
    synopsis: 'Mort Rainey író egy tóparti házban próbálja kiheverni házassága széthullását. Egy John Shooter nevű idegen azzal vádolja, hogy ellopta a novelláját, és egyre fenyegetőbben követeli, hogy Mort bizonyítsa az igazát.',
    source: 'https://www.sonypictures.com/movies/secretwindow',
  },
  tt0369838: {
    duration: 59, // The BBC Earth streaming edition.
    synopsis: 'Kr. u. 79-ben a Vezúv kitörése hamu és törmelék alá temeti Pompejit és Herculaneumot. A dramatizált dokumentumfilm a pompeji lakosok utolsó óráit eleveníti fel.',
    source: 'https://tv.apple.com/us/show/pompeii---the-last-day/umc.cmc.749nlwoc28i20csy7h01x8jf3',
  },
  tt0401997: {
    genres: ['thriller', 'crime', 'drama'],
    source: 'https://www.universalpicturesathome.com/movies/breach',
  },
  tt0402399: {
    duration: 135, // The theatrical cut in the Criterion edition.
    source: 'https://www.criterion.com/films/28713-the-new-world',
  },
  tt0412796: {
    duration: 110,
    source: 'https://tribecafilm.com/festival/archive/512d07321c7d76e0460029c0-when-the-road-bends-tales',
  },
  tt0424774: {
    genres: ['scifi', 'action', 'adventure', 'fantasy'],
    source: 'https://www.miramax.com/movie/the-adventures-of-sharkboy-and-lavagirl/',
  },
  tt0432348: {
    genres: ['horror', 'thriller'],
    source: 'https://www.lionsgate.com/movies/saw-2',
  },
  tt0449994: {
    duration: 213, // The version in the Austrian theatrical press kit.
    source: 'https://archiv.polyfilm.at/jodhaa_akbar/jodhaa-akbar_presseheft_a.pdf#page=1',
  },
  tt0450426: {
    duration: 119,
    source: 'https://www.classification.gov.au/titles/gallipoli-5',
  },
  tt0454082: {
    duration: 84, // The cut in the international sales catalogue.
    source: 'https://static1.squarespace.com/static/54e404e0e4b0b8a8c800d3ac/t/5897b64fd2b857905a6ff151/1486337643824/EFM%2B2017%2BCATALOGUE%2Bweb%2Bversion%2B.pdf#page=12',
  },
  tt0462441: {
    duration: 119,
    source: 'https://play.google.com/store/movies/details/Amazing_Journey_The_Story_of_The_Who?hl=en&id=cRD1Yt3lNq0',
  },
  tt0468094: {
    genres: ['drama'],
    source: 'https://www.filmconsortium.com/the-road-to-guantanamo',
  },
  tt0493101: {
    duration: 103, // The Rome premiere edition of the fiction anthology.
    genres: ['drama'],
    source: 'https://www.romacinemafest.it/wp-content/uploads/2016/09/Catalogue-Rome-Film-Fest-2008-eng.pdf#page=25',
  },
  tt0848537: {
    genres: ['comedy', 'action', 'adventure', 'fantasy', 'animation'],
    source: 'https://www.youtube.com/watch?v=CGuMrZUt2sQ',
  },
  tt0945513: {
    synopsis: 'Colter Stevens százados egy ismeretlen férfi testében tér magához egy Chicago felé tartó vonaton. Újra és újra átéli a robbanás előtti nyolc percet, hogy megtalálja a merénylőt, mielőtt az ismét lecsap.',
    source: 'https://www.swank.com/k-12-schools/details/22734-source-code',
  },
  tt1167473: {
    duration: 52,
    source: 'https://www.idfa.nl/en/film/fcdfcf62-a0d4-4a4b-a61d-5b993785af28/keep-not-silent/',
  },
  tt12078990: {
    duration: 57,
    source: 'https://www.classification.gov.au/titles/money-heist-phenomenon',
  },
  tt1721677: {
    duration: 111,
    source: 'https://fastermovie.com/videos/fastest',
  },
  tt2636806: {
    genres: ['drama'],
    source: 'https://www.austrianfilms.com/jart/prj3/afc-new/data/uploads/katalog_REVIEW2013_einseitig.pdf#page=22',
  },
  tt2853614: {
    genres: ['comedy', 'crime'],
    source: 'https://www.sansebastianfestival.com/2013/sections_and_films/pearls/7/611901/in',
  },
  tt2967856: {
    year: 2018,
    source: 'https://www.festival-cannes.com/f/another-day-of-life/',
  },
  tt3195644: {
    duration: 97,
    source: 'https://www.classification.gov.au/titles/insidious-chapter-3',
  },
  tt3970482: {
    duration: 133,
    source: 'https://filmsandfestivals.britishcouncil.org/projects/roger-waters-the-wall',
  },
  tt4016934: {
    genres: ['thriller', 'drama', 'romance'],
    source: 'https://www.koreanfilm.or.kr/eng/films/index/filmsView.jsp?movieCd=20144444',
  },
  tt4116284: {
    synopsis: 'Joker át akarja venni az uralmat Gotham felett, Batmannek pedig segítségre van szüksége, hogy megállítsa. Közben Bruce Wayne véletlenül örökbe fogadja az árva Dick Graysont, aki Robin néven szeretne a társa lenni.',
    source: 'https://www.youtube.com/watch?v=ewbaQTEakUo',
  },
  tt4661600: {
    title: 'Sanjay szupercsapata',
    duration: 7,
    genres: ['action', 'fantasy', 'animation'],
    source: 'https://tv.apple.com/hu/movie/sanjay-szupercsapata/umc.cmc.5686hqjm5mmgiqk5x1zdlg3z?l=hu',
  },
  tt7133686: {
    genres: ['comedy', 'scifi', 'action', 'adventure', 'animation'],
    source: 'https://www.netflix.com/title/80988892',
  },
  tt7979580: {
    duration: 110,
    source: 'https://www.classification.gov.au/titles/mitchells-vs-machines',
  },
  tt8430054: {
    duration: 89,
    genres: ['animation', 'documentary'],
    synopsis: 'Amin Afganisztánból menekült Dániába. Az esküvőjére készülve egy régi barátjának mesél a meneküléséről és a titokról, amelyet évtizedek óta őriz. A dokumentumfilm animációval idézi fel az emlékeit.',
    source: 'https://www.merfilm.no/en/films/flee',
  },
  tt16379454: {
    duration: 40,
    source: 'https://www.fullframefest.org/film/the-martha-mitchell-effect/',
  },
  tt1844735: {
    duration: 61,
    genres: ['drama'],
    source: 'https://www.festival-cannes.com/en/f/mekong-hotel/',
  },
  tt32560777: {
    duration: 83,
    synopsis: 'Plankton világuralmi terve kútba esik, számítógép-felesége, Karen pedig nélküle akarja elpusztítani a világot. Planktonnak Spongyabob segítségét kell kérnie, hogy megállítsa.',
    source: 'https://www.netflix.com/tudum/articles/animated-movies',
  },
  tt33305572: {
    genres: ['drama'],
    source: 'https://polishfilmfestival.com/movie/chopin-chopin/',
  },
}
