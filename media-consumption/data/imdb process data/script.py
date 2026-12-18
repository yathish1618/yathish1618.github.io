
import pandas as pd
import re


# --------------------------------------------------
# Helper: Read IMDb CSV and normalize column names
# Equivalent to R's default check.names=TRUE
# --------------------------------------------------

def read_imdb_csv(filename):
    df = pd.read_csv(
        filename,
        na_values=[""],
        keep_default_na=True
    )

    # Approximate R's make.names(check.names=TRUE)
    df.columns = [
        re.sub(r"[^A-Za-z0-9._]", ".", str(col))
        for col in df.columns
    ]

    # Convert numeric columns with whole-number values
    # and missing values to nullable integers.
    for col in df.select_dtypes(include=["float64"]).columns:
        values = df[col].dropna()

        if len(values) > 0 and (values % 1 == 0).all():
            df[col] = df[col].astype("Int64")

    return df


# --------------------------------------------------
# 1. Read original IMDb exports
# --------------------------------------------------

# Corrections CSV has correct date watched and date rewatched.
# Created (when it was added to list) is used for sorting -
# proxy for watch/rewatch date.

movies = read_imdb_csv("Movies I've Seen.csv")
movies["mediaType"] = "Movies"

docus = read_imdb_csv("Documentaries_Shorts.csv")
docus["mediaType"] = "Documentaries"

tv = read_imdb_csv("TV Series.csv")
tv["mediaType"] = "TV Series"

games = read_imdb_csv("Games.csv")
games["mediaType"] = "Games"


# --------------------------------------------------
# 2. Combine first watches
# --------------------------------------------------

all_firsts = pd.concat(
    [movies, docus, tv, games],
    ignore_index=True,
    sort=False
)

all_firsts["Rewatch.No."] = 0


# --------------------------------------------------
# 3. Read rewatch exports
# --------------------------------------------------

re1 = read_imdb_csv("Rewatches #1.csv")
re1["Rewatch.No."] = 1

re2 = read_imdb_csv("Rewatches #2.csv")
re2["Rewatch.No."] = 2

re3 = read_imdb_csv("Rewatches #3.csv")
re3["Rewatch.No."] = 3

all_res = pd.concat(
    [re1, re2, re3],
    ignore_index=True,
    sort=False
)


# --------------------------------------------------
# 4. Add mediaType to rewatch records
# --------------------------------------------------

mediatypelookup = all_firsts[["Const", "mediaType"]]

all_res = all_res.merge(
    mediatypelookup,
    on="Const",
    how="left",
    sort=True
)


# --------------------------------------------------
# 5. Combine first watches and rewatches
# --------------------------------------------------

fin = pd.concat(
    [all_firsts, all_res],
    ignore_index=True,
    sort=False
)

# Initially extract year from Created
fin["Date.Watched"] = fin["Created"].astype("string").str[:4]


# --------------------------------------------------
# 6. Read and process corrections
# --------------------------------------------------

# Preserve original column names (equivalent to check.names=FALSE)
corrections = pd.read_csv("corrections.csv")

# Rename first column to Const
corrections.rename(
    columns={corrections.columns[0]: "Const"},
    inplace=True
)

# Make sure Created is in YYYY-MM-DD format.
# Original R logic checks whether the first date
# starts with a two-digit day.

if not corrections.empty and "Created" in corrections.columns:
    first_date = str(corrections.loc[0, "Created"])

    if len(first_date.split("-")[0]) == 2:
        corrections["Created"] = pd.to_datetime(
            corrections["Created"],
            format="%d-%m-%Y"
        ).dt.strftime("%Y-%m-%d")


# --------------------------------------------------
# 7. Merge corrections
# --------------------------------------------------

fin = fin.merge(
    corrections,
    on=["Const", "Rewatch.No."],
    how="left",
    suffixes=(".x", ".y"),
    sort=True
)


# --------------------------------------------------
# 8. Resolve Created and Date.Watched columns
# --------------------------------------------------

# Use original Created when correction is missing
fin["Created.y"] = fin["Created.y"].fillna(fin["Created.x"])

# Rename corrected/final Created column
fin.rename(
    columns={"Created.y": "Created"},
    inplace=True
)

# Use original Date.Watched when correction is missing
fin["Date.Watched.y"] = fin["Date.Watched.y"].fillna(
    fin["Date.Watched.x"]
)

# Rename corrected/final Date.Watched column
fin.rename(
    columns={"Date.Watched.y": "Date.Watched"},
    inplace=True
)

# Drop intermediate columns
fin.drop(
    columns=["Created.x", "Date.Watched.x"],
    inplace=True
)


# --------------------------------------------------
# 9. Final cleanup
# --------------------------------------------------

# Drop Original.Title if present
fin.drop(
    columns=["Original.Title"],
    errors="ignore",
    inplace=True
)
# Preserve order of columns as per original R script and its implementation
fin = fin[['Const', 'Rewatch.No.', 'Position', 'Modified', 'Description', 'Title', 'URL', 'Title.Type', 'IMDb.Rating', 'Runtime..mins.', 'Year', 'Genres', 'Num.Votes', 'Release.Date', 'Directors', 'Your.Rating', 'Date.Rated', 'mediaType', 'Created', 'Date.Watched']]
fin['Description'] = 'NA'
fin['Date.Watched'] = fin['Date.Watched'].astype(int)

# --------------------------------------------------
# 10. Export
# --------------------------------------------------

fin.to_csv(
    "imdb-ratings.csv",
    index=False
)

print(
    f"Export complete: {len(fin)} records written "
    f"to imdb-ratings.csv"
)
