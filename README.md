# Clean Songs

A web app that finds cuss words in English and Spanish songs, lets you review them,
and saves a clean MP3 file. It can remove just the voice on those words and keep the
music, and it checks the words against lyrics from lrclib.net. It runs on GitHub Pages; the audio is processed in your
browser and is never uploaded.

## Put it online (one time)

1. On github.com, create a new **public** repository, for example `clean-songs`.
2. Choose **uploading an existing file**, drag in all the files from this folder, and click **Commit changes**.
3. Go to **Settings → Pages**. Under "Build and deployment" pick **Deploy from a branch**,
   choose **main** and **/ (root)**, then **Save**.
4. After a minute or two your app is at `https://StrawTripod1360.github.io/clean-songs/`.

## Use it

Pick a song, choose the language, press **Find the words**, check the red and yellow
words, then make and download the clean version. A computer with Chrome or Edge works
best. The first run downloads a speech model, so it takes longer.

## Limits

- Speech recognition on singing misses and mishears words, especially with loud music
  or fast rap. Always listen to the result, and use "Start censoring here" for misses.
- Word timing can be slightly off. Raise the "extra time" value if part of a word is audible.
- Voice separation is not perfect: a faint trace of voice can remain. It is slow
  without a graphics processor. It uses the UVR-MDX-NET Inst HQ 3 model by the
  Ultimate Vocal Remover team.
- Lyrics are added by volunteers and may be missing or wrong.

## Change the word lists

Edit `words.js`, or use "My word lists" in the app.

Developers: `npm test`.
