# readmyboard

The source code of [readmyboard.com](https://readmyboard.com): play online chess on your
physical board. A phone or webcam watches the board, sends your moves to Lichess and reads
your opponent's replies out loud. It also has chess lessons, your games, studies and an
analysis board.

## License

GPL-3.0-or-later, see [LICENSE](LICENSE). The site is built on GPL software:
[chessground](https://github.com/lichess-org/chessground),
[chessops](https://github.com/niklasf/chessops),
[lichess-pgn-viewer](https://github.com/lichess-org/pgn-viewer) and
[Stockfish](https://stockfishchess.org/).

## Running it

Node.js 20 or newer:

```sh
npm install
npm run dev      # http://localhost:5173
npm test
npm run build
```

## About this repository

This is a copy of the code behind the live site, updated with each release. Development
happens elsewhere, so pull requests here aren't merged directly. Bug reports and ideas are
very welcome: open an issue, or join the [Discord](https://discord.gg/Mnmz3a4JH).
