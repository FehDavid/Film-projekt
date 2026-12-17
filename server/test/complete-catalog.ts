export const seedCatalog = `
  INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, synopsis)
  SELECT 'complete-' || n, 'tt850000' || n, 'Movie ' || n, 2020, 100,
    ARRAY['horror','comedy','adventure'], CASE WHEN n % 2 = 0 THEN 'known' ELSE 'hidden' END, 'Story ' || n
  FROM generate_series(1,60) n;
  INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
  SELECT id, imdb_id, 'https://image.tmdb.org/t/p/w500/' || imdb_id || '.jpg', 7.5
  FROM film_app.movie_catalog WHERE id LIKE 'complete-%'`
