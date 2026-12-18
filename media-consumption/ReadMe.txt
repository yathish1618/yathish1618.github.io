Notes for updating imdb-ratings.csv
Export all lists and run python script

Notes for updating goodreads-ratings.csv
Multiple problems. No book cover link and average rating dropped.
- in latest export csv, add average rating looking column right after my rating. vlookup from existing export and manually fill for the latest (only for read books)
- vlookup last two columns (coverlink and year for read) as well (only for read books)
- In index.html page there is commented out code. Uncomment it. It's the goodreads widget that fetches and displays latest 200 books I've read. 
- The custom JS script below that will parse all that crap and give a nice csv with book id and required image code. Run this code in console. 
- In the csv do vlookup and update the book cover links which are still missing in the last column
- Filter all "read" books and make sure all these have the last column year filled along with average rating and book cover links. 
- For some books date read is not getting exported in the goodreads csv. Vlook up date read from existing csv where I've manually updated it for missing books (only 5-6 books)

Notes for updating music - nothing to do here. Refer to ../music-library/