# couchstack

Find a movie, press one button, watch it in Jellyfin. Couchstack is one page on top of Radarr, Sonarr, Prowlarr, qBittorrent and Jellyfin, so you rarely have to open them.

![Searching for a movie in Couchstack](website/screenshot.png)

- **Find a movie or a show** and press Add. You see how far the download is, and when it's ready.
- **Library** has everything that's here already. You can watch it, remove it, or pick another copy.
- **Setup** looks at the five apps and says what's wrong in plain words, often with a button that fixes it.
- **VPN** shows if the downloads go through it.
- **Phones** makes your phone the remote.
- **Set it all up for me** gets the five apps for you when you don't have them yet.

Couchstack doesn't include any media or search sources. It connects to your own apps and whatever sources you add in Prowlarr. Only download what you're allowed to.

Downloads clean up after themselves. Couchstack sets qBittorrent once to stop seeding after 5 minutes, and Radarr or Sonarr then removes the download. Your library keeps its copy. If a site wants you to seed longer, set your own limit in qBittorrent, under Tools > Options > BitTorrent, before you connect it. Couchstack leaves that alone.

## Install it

For Windows 11. Get [couchstack-setup.exe](https://github.com/EstebanCodez/couchstack-app/releases/latest/download/couchstack-setup.exe) and open it. Windows may show a blue box, "Windows protected your PC", because the file isn't signed. Click **More info**, then **Run anyway**. New versions install by themselves while its window is closed. You can turn that off under **About**, or click the button at the top to get one right away.

If Smart App Control is on in Windows Security, Windows blocks the app.

## Look at it without installing

You need [Node](https://nodejs.org) 26. Five pretend apps start with it, so nothing here touches real ones.

```powershell
npm run pretend
```

Open http://localhost:3000 and search for `phantom`.

## Work on it

| Command | What it does |
|---|---|
| `npm install` | gets the four packages |
| `npm test` | runs the tests |
| `npm start` | the page in your browser, on your real apps. An Add is real here |
| `npm run desktop` | the app in its own window |
| `npm run setup-file` | makes the setup file, in `dist` |

For a new version, change `version` in `package.json` and `package-lock.json`, and push that to `main`. GitHub makes the setup file and puts it online by itself, and the app finds it within a day.

Movie details and posters come from TMDB, show details from TheTVDB. This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.

## License

Free to use, change and share. If you hand out a changed version, you hand out its code too, under the same license.

License: GNU General Public License, version 3 or (at your option) any later version. The whole text is in [LICENSE](LICENSE). The letters, IBM Plex, have [a license of their own](public/plex-license.txt).
