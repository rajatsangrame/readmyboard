// Chess Fundamentals: the app's own short lessons and practice positions on
// basic topics (tactics, attacking the king, strategy, endgames, calculation).
//
// The positions were made for this book, except those marked "Lichess puzzle":
// they come from the Lichess puzzle database (https://database.lichess.org),
// released into the public domain (CC0). Lessons and explanations are our own.
//
// All are checked with Stockfish by scripts/check_fundamentals.ts: each move
// you have to find is the only good one, and each reply is the opponent's best.
// Run it after any edit.

import type { Chapter, Exercise, ReadingPart } from "../types.ts";

/** One topic: a lesson read before its exercises. */
interface Topic {
  id: string;
  title: string;
  /** Lesson paragraphs, plain text (HTML-escaped here). */
  lesson: string[];
  exercises: Omit<Exercise, "number" | "theme" | "level">[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Builds a chapter with one practice section per topic. In each, the lesson
 * comes first, then the topic's puzzles (all Level 1, numbered from 1).
 */
function chapter(id: string, number: number, title: string, topics: Topic[]): Chapter {
  return {
    id,
    number,
    title,
    sections: topics.map((t) => {
      const exercises: Exercise[] = t.exercises.map((e, i) => ({ ...e, number: i + 1, theme: t.title, level: 1 }));
      const first = exercises[0];
      const reading: ReadingPart[] = [
        {
          id: `${t.id}-lesson`,
          title: t.title,
          subtitle: "Lesson",
          blocks: t.lesson.map((p) => ({ t: "p" as const, html: `<p>${esc(p)}</p>` })),
        },
      ];
      // The trainer shows prose parts before the exercise that the next
      // "game" part opens with: this anchor puts the lesson before puzzle 1.
      if (first)
        reading.push({
          id: `${t.id}-anchor`,
          title: t.title,
          game: 1,
          blocks: [
            {
              t: "board",
              fen: first.fen,
              side: first.sideToMove,
              analysis: false,
              task: { id: first.id, label: first.label ?? t.title, prompt: first.prompt ?? "" },
            },
          ],
        });
      return { id: t.id, title: t.title, practice: true, games: [], exercises, reading };
    }),
  };
}

// ── Tactics ──────────────────────────────────────────────────────────────

const tactics = chapter("fund-tactics", 1, "Tactics", [
  {
    id: "fund-fork",
    title: "Forks",
    lesson: [
      "A fork is one piece attacking two things at once. Your opponent can only save one of them.",
      "Knights are the best forkers because their jumps are easy to miss, but pawns, queens and even kings can fork too.",
      "Look at checks first: a check that also attacks a loose piece is a fork your opponent has to answer.",
    ],
    exercises: [
      {
        id: "fund-fork-1",
        label: "Fork 1",
        prompt: "White to play and win the queen.",
        fen: "1r4k1/5ppp/2q5/3N4/8/8/5PPP/3R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Ne7+"],
        line: "Ne7+ Kf8 Nxc6",
        explanation:
          "<p>1.Ne7+! The knight checks the king and attacks the queen at the same time. 1...Kf8 2.Nxc6 and White is a queen up.</p>" +
          "<p>1.Nf6+? Qxf6 and the knight is simply lost.</p>",
      },
      {
        id: "fund-fork-2",
        label: "Fork 2",
        prompt: "White to play and win a piece.",
        fen: "3q2k1/pp3ppp/2n1n3/8/3P4/8/PP3PPP/3Q1RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["d5"],
        line: "d5",
        explanation:
          "<p>1.d5! A pawn fork: the pawn attacks both knights. 1...Ned4 2.dxc6 and White wins a knight.</p>" +
          "<p>1.Qa4? Qd5 and the d4 pawn falls instead.</p>",
      },
      {
        id: "fund-fork-3",
        label: "Fork 3",
        prompt: "White to play and win a piece.",
        fen: "r1bqk2r/ppp2ppp/4pn2/8/1bPP4/3B1N2/PP3PPP/R1BQ1RK1 w kq - 0 1",
        sideToMove: "w",
        solution: ["Qa4+"],
        line: "Qa4+ Qd7 Qxb4",
        explanation:
          "<p>1.Qa4+! checks the king and, along the 4th rank, hits the loose bishop on b4. Black must deal with the check: 1...Qd7 2.Qxb4 and White is a piece up. A queen check that also attacks an unprotected piece is a fork.</p>" +
          "<p>1.Bd2? Bxd2 2.Qxd2 only swaps bishops, and the chance is gone.</p>",
      },
    ],
  },
  {
    id: "fund-pin",
    title: "Pins",
    lesson: [
      "A pin: a piece cannot move, or shouldn't, because a more valuable piece stands behind it on the same line.",
      "When the piece behind is the king, the pin is absolute: the pinned piece may not move at all. When it is the queen or a rook, the pin is relative: moving is legal but loses material.",
      "Attack a pinned piece again, ideally with a pawn. It cannot run away.",
    ],
    exercises: [
      {
        id: "fund-pin-1",
        label: "Pin 1",
        prompt: "White to play and win the queen.",
        fen: "2r5/pp3pkp/6p1/4q3/8/2P1B3/5PPP/3Q2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bd4"],
        line: "Bd4",
        explanation:
          "<p>1.Bd4! pins the queen to the king on g7. It cannot step away, and taking the bishop doesn't help: 1...Qxd4 2.Qxd4+ and White has won the queen for the bishop.</p>" +
          "<p>1.Bd4! Re8 2.Bxe5+ Rxe5 is the same story.</p>" +
          "<p>1.Bxa7? Kg8 and the chance is gone.</p>",
      },
      {
        id: "fund-pin-2",
        label: "Pin 2",
        prompt: "White to play and win a piece.",
        fen: "r4rk1/pp1bqppp/3p1n2/2p1n3/8/1BNP4/PPP2PPP/R1BQR1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["f4"],
        line: "f4",
        explanation:
          "<p>1.f4! The knight on e5 is pinned to the queen by the rook on e1. It is allowed to move, but then the rook takes the queen on e7, so the knight is lost. 1...Nfg4 2.fxe5 and White wins a knight for a pawn.</p>" +
          "<p>1.d4? cxd4 and the c5-pawn wins a pawn instead: always check the square your pawn moves to.</p>",
      },
      {
        id: "fund-pin-3",
        label: "Pin 3",
        prompt: "White to play and win the queen.",
        fen: "4r3/4q1kp/2pp1pp1/1p2p3/4P3/3PQ3/1PP2PPP/R5K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Ra7"],
        line: "Ra7 c5 Rxe7+",
        explanation:
          "<p>1.Ra7! pins the queen to the king along the 7th rank. She cannot leave the rank, and the rook is guarded by the queen on e3. 1...c5 2.Rxe7+ Rxe7 and White has won the queen for a rook.</p>" +
          "<p>1.Qa7? Qxa7 2.Rxa7+ Kg8 just trades queens.</p>",
      },
    ],
  },
  {
    id: "fund-skewer",
    title: "Skewers",
    lesson: [
      "A skewer is the opposite of a pin: the more valuable piece is in front, the less valuable one behind it on the same line.",
      "Attack the front piece, usually the king with a check. When it steps out of the way, you take what was behind it.",
      "Look for a king and a queen or rook standing on the same file, rank or diagonal.",
    ],
    exercises: [
      {
        id: "fund-skewer-1",
        label: "Skewer 1",
        prompt: "White to play and win the queen.",
        fen: "4q3/6pp/8/4k3/8/8/5PPP/R5K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Re1+"],
        line: "Re1+ Kf6 Rxe8",
        explanation:
          "<p>1.Re1+! The king is in front and the queen behind it on the same file. 1...Kf6 2.Rxe8 and White wins the queen.</p>" +
          "<p>1.Ra5+? Kd4 and there is nothing behind the king on the 5th rank.</p>",
      },
      {
        id: "fund-skewer-2",
        label: "Skewer 2",
        prompt: "White to play and win the queen.",
        fen: "rnbq3r/ppp1k1pp/3bp3/3p4/3P4/2NB4/PPP2PPP/R1BQ1RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bg5+"],
        line: "Bg5+",
        explanation:
          "<p>1.Bg5+! checks the king along the diagonal, and the queen on d8 stands right behind it. Black has no f-pawn to block on f6, so the king must step aside: 1...Kd7 2.Bxd8 Kxd8 and White has won the queen for a bishop.</p>",
      },
      {
        id: "fund-skewer-3",
        label: "Skewer 3",
        prompt: "White to play and win.",
        fen: "R7/P4k2/8/8/8/6K1/8/r7 w - - 0 1",
        sideToMove: "w",
        solution: ["Rh8"],
        line: "Rh8",
        explanation:
          "<p>1.Rh8! moves out of the pawn's way and sets a skewer trap. If 1...Rxa7 2.Rh7+ Ke6 3.Rxa7: the check along the 7th rank wins the rook behind the king. If 1...Kg7 2.a8=Q Rxa8 3.Rxa8 and White is a rook up. Black can only give a few checks before the white king hides.</p>" +
          "<p>1.Kf3? Kg7 and the black king reaches the safe g7-square; now the rook on a8 is stuck in front of its pawn and it is a draw.</p>",
      },
    ],
  },
  {
    id: "fund-discovered",
    title: "Discovered attacks",
    lesson: [
      "A discovered attack happens when one piece moves out of the way and uncovers an attack by the piece behind it. Two things happen in one move, so the opponent often cannot answer both.",
      "The piece that moves is free to do damage of its own. The strongest version is when it gives check: the opponent must deal with the check, and the uncovered piece then takes its target.",
      "To find one, look for your queen, rook or bishop lined up with an enemy piece, with only one of your own pieces in between. Then ask where that piece can go with check.",
    ],
    exercises: [
      {
        // Lichess puzzle 0QjQl
        id: "fund-discovered-1",
        label: "Discovered attack 1",
        prompt: "White to play and win the queen.",
        fen: "2r2k1r/p4pp1/3qpb1p/1bppN3/5Q2/2P5/PPB2PPP/R4RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Ng6+"],
        line: "Ng6+ fxg6 Qxd6+",
        explanation:
          "<p>1.Ng6+! The knight stands between the two queens, so it leaves with check and uncovers the attack on d6. 1...fxg6 2.Qxd6+ and White has won a queen for a knight.</p>" +
          "<p>1.Nd3? also uncovers the queens, but without check. Black simply takes first: 1...Qxf4 2.Nxf4 Bxf1 and White loses a rook for a bishop.</p>",
      },
      {
        // Lichess puzzle 6K4IR
        id: "fund-discovered-2",
        label: "Discovered attack 2",
        prompt: "White to play and win the queen.",
        fen: "1k2r3/pp4bp/8/2Pr4/6Q1/8/1P3PP1/1qBR1K2 w - - 0 1",
        sideToMove: "w",
        solution: ["Bf4+"],
        line: "Bf4+ Ka8 Rxb1",
        explanation:
          "<p>1.Bf4+! The bishop is the only piece between the white rook and the black queen. It moves away with check, and the rook on d1 attacks the queen. 1...Ka8 2.Rxb1 wins it.</p>" +
          "<p>1.Rxd5? grabs a rook but gives away the bishop with check: 1...Qxc1+ 2.Rd1 Qh6 and it is Black who is winning.</p>",
      },
      {
        // Lichess puzzle 4wKMX
        id: "fund-discovered-3",
        label: "Discovered attack 3",
        prompt: "White to play and win the queen.",
        fen: "r3kb2/1pp2p2/p3b2r/6pp/3qP1nP/2NB1P2/PPP3P1/R2QK2R w KQq - 0 1",
        sideToMove: "w",
        solution: ["Bb5+"],
        line: "Bb5+ axb5 Qxd4",
        explanation:
          "<p>1.Bb5+! The two queens face each other on the d-file with only the bishop on d3 between them. The bishop goes with check, so Black has no time to take on d1. 1...axb5 2.Qxd4 and White has won the queen for a bishop.</p>" +
          "<p>1.fxg4? wins a knight but misses the threat: 1...Bc5! and the queen is coming to f2.</p>",
      },
    ],
  },
  {
    id: "fund-double-check",
    title: "Double check",
    lesson: [
      "A double check is a discovered attack where both pieces give check at once. One capture or one block cannot stop two checks, so the king has to move.",
      "That makes a double check very powerful. The checking pieces can even stand where they could normally be taken, because there is no time to take them.",
      "When your rook, bishop or queen is lined up with the enemy king and your own piece stands in between, look for a move of that piece that gives check too.",
    ],
    exercises: [
      {
        // Lichess puzzle 0vV20
        id: "fund-double-check-1",
        label: "Double check 1",
        prompt: "White to play and mate in two.",
        fen: "6k1/pp5p/2b2rN1/2b5/3p4/6Q1/Pq3PP1/4R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Ne7+"],
        line: "Ne7+ Kf7 Qg8#",
        explanation:
          "<p>1.Ne7+! The knight checks from e7 and uncovers the queen on the g-file: double check. The bishop could take the knight, but then the queen would still be giving check. 1...Kf7 2.Qg8# with the knight guarding g8. 1...Kh8 2.Qg8# is the same.</p>" +
          "<p>1.Ne5+? is only a single check from the queen. After 1...Kh8 there is no mate, and Black is winning with the extra material.</p>",
      },
      {
        // Lichess puzzle 1gTWY
        id: "fund-double-check-2",
        label: "Double check 2",
        prompt: "Black to play and mate in two.",
        fen: "1r5k/4qp1P/2p3p1/p5p1/Pr1Pp3/KP2P1Q1/2P2P2/1R1R4 b - - 0 1",
        sideToMove: "b",
        solution: ["Rxb3+"],
        line: "Rxb3+ Ka2 Ra3#",
        explanation:
          "<p>1...Rxb3+! The rook checks along the 3rd rank and uncovers the queen on the diagonal from e7 to a3. The rook could be taken by a pawn or a rook, but not in a double check: the king must move. 2.Ka2 Ra3#, because the queen protects the rook.</p>" +
          "<p>1...Rxa4+? 2.Kb2 lets the king slip away, and Black has nothing better than a draw.</p>",
      },
      {
        // Lichess puzzle 10zfK
        id: "fund-double-check-3",
        label: "Double check 3",
        prompt: "White to play and win a rook.",
        fen: "8/p2rk2p/1p3pp1/4P3/2r5/6P1/P2R3P/4R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["exf6+"],
        line: "exf6+ Kxf6 Rxd7",
        explanation:
          "<p>1.exf6+! Even a pawn can give a double check: the pawn attacks the king, and the rook on e1 checks along the open e-file. The king has to move, so it cannot keep protecting the rook on d7. 1...Kxf6 2.Rxd7 and White is a rook up.</p>" +
          "<p>1.Rxd7+? takes too early. After 1...Kxd7 the rooks are swapped and the win is gone.</p>",
      },
    ],
  },
  {
    id: "fund-windmill",
    title: "The windmill",
    lesson: [
      "A windmill is a discovered check that repeats. A rook gives check, then moves away and uncovers a check from a bishop. While the king deals with that, the rook comes back with check, and it all starts again.",
      "Every time the rook moves away it can take something, because the opponent must answer the check from the bishop. The king just steps back and forth between two squares while the pieces disappear.",
      "Look for it when your bishop points at the enemy king's corner and your rook can check on the square next to the king, protected by the bishop. Do not stop too early: use each turn to take the most valuable thing, and leave the windmill only when you can win something big.",
      "The most famous windmill is Torre against Lasker, Moscow 1925. Torre let his queen be taken, his rook then took two pawns and a bishop with one check after another, and at the end it won the queen back.",
    ],
    exercises: [
      {
        // Lichess puzzle 25YAS
        id: "fund-windmill-1",
        label: "Windmill 1",
        prompt: "White to play. Use the windmill to win the queen.",
        fen: "8/4R1pk/p1p3pp/7q/8/6P1/PBP2n1P/6K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxg7+"],
        line: "Rxg7+ Kh8 Rxg6+ Kh7 Rg7+",
        explanation:
          "<p>1.Rxg7+! The bishop on b2 protects the rook. 1...Kh8 2.Rxg6+ The rook takes a second pawn and uncovers the bishop's check. 2...Kh7 3.Rg7+ and back again. 3...Kh8 4.Rg5+ This time the rook goes to attack the queen: 4...Kh7 5.Rxh5. Two pawns and a queen.</p>" +
          "<p>1.Kxf2? takes the knight but lets the queen escape with check: 1...Qf5+ and Black is winning.</p>",
      },
      {
        // Lichess puzzle 3tDb1
        id: "fund-windmill-2",
        label: "Windmill 2",
        prompt: "Black to play. Start the windmill and win material with every turn.",
        fen: "br6/3n2p1/5nk1/2b1p2p/6r1/P1N3PP/1PP1QP2/R1B2RK1 b - - 0 1",
        sideToMove: "b",
        solution: ["Rxg3+"],
        line: "Rxg3+ Kh2 Rg2+ Kh1 Rxf2+",
        explanation:
          "<p>1...Rxg3+! The f2-pawn is pinned by the bishop on c5, so it cannot take the rook. 2.Kh2 Rg2+ The bishop on a8 protects the rook. 3.Kh1 Rxf2+ The second capture, with a check from the bishop. If 4.Kg1 the other bishop takes over: 4...Rxe2+ wins the queen with another discovered check. That makes three captures by one rook.</p>" +
          "<p>1...Rh8? is too slow. After 2.Kh2 the rook on g4 is still attacked and White is winning.</p>",
      },
      {
        // Lichess puzzle 6muLm
        id: "fund-windmill-3",
        label: "Windmill 3",
        prompt: "Black to play. White's knight forks everything, but Black has a windmill.",
        fen: "5r2/pb4kp/1p2N1p1/4q1r1/8/2P4Q/P4PP1/1R3RK1 b - - 0 1",
        sideToMove: "b",
        solution: ["Qxe6"],
        line: "Qxe6 Qxe6 Rxg2+ Kh1 Rgxf2+ Kg1 Rg2+",
        explanation:
          "<p>1...Qxe6! gives up the queen to start the windmill. 2.Qxe6 Rxg2+ 3.Kh1 Rgxf2+ 4.Kg1 Rg2+ The rook has already taken two pawns. 5.Kh1 Re2+ The bishop checks, and the rook attacks the queen. 6.Kg1 Rxf1+ 7.Rxf1 Rxe6 and Black has won the queen back with a lot of extra material.</p>" +
          "<p>1...Kg8? steps out of the check but loses a rook: 2.Nxg5.</p>",
      },
    ],
  },
  {
    id: "fund-overload",
    title: "Overloading",
    lesson: [
      "Overloading: one defender with two jobs. It cannot do both.",
      "Take one of the things it guards. If it recaptures, its other job is left undone; if it doesn't, you have simply won material.",
      "Ask of every enemy defender: what else is this piece guarding?",
    ],
    exercises: [
      {
        id: "fund-overload-1",
        label: "Overloading 1",
        prompt: "White to play and win material.",
        fen: "3r2k1/pp3ppp/8/8/3q4/8/PQ3PPP/4R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qxd4"],
        line: "Qxd4",
        explanation:
          "<p>1.Qxd4! The rook on d8 has two jobs: it guards the queen and the back rank. It cannot do both. 1...Rxd4 2.Re8# is mate, so Black is simply a queen down.</p>" +
          "<p>1.Re8+? Rxe8 2.Qxd4 Re1# and now it is White's back rank that collapses.</p>",
      },
      {
        id: "fund-overload-2",
        label: "Overloading 2",
        prompt: "White to play and mate in 2.",
        fen: "3r2k1/pbp2ppp/1p3q2/5N2/6Q1/8/PPP2PPP/3R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxd8+"],
        line: "Rxd8+ Qxd8 Qxg7#",
        explanation:
          "<p>1.Rxd8+! The black queen has two jobs: guarding the rook on d8 and guarding g7. She cannot do both. 1...Qxd8 2.Qxg7# and the knight on f5 supports the mate.</p>" +
          "<p>1.Ne3? Rxd1+ 2.Qxd1 and the chance is gone.</p>",
      },
      {
        id: "fund-overload-3",
        label: "Overloading 3",
        prompt: "White to play and win a piece.",
        fen: "r2q1rk1/ppp2ppp/b1np4/8/5B2/3BPQ2/PPP2PPP/R2R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bxa6"],
        line: "Bxa6 bxa6 Qxc6",
        explanation:
          "<p>1.Bxa6! The b7-pawn guards both the bishop on a6 and the knight on c6, but it can only take once. 1...bxa6 2.Qxc6 and White is a piece up.</p>" +
          "<p>1.Qxc6? bxc6 2.Bxa6 gives the queen for two minor pieces: take with the cheaper piece first.</p>",
      },
    ],
  },
  {
    id: "fund-xray",
    title: "X-ray",
    lesson: [
      "A rook, bishop or queen keeps its power through another piece on the same line: it 'sees' through it.",
      "A rook behind your queen still controls the squares in front of the queen. When the pieces in between are exchanged, the piece behind joins in.",
      "It works in defence too: a piece can protect a square through the enemy piece attacking it.",
    ],
    exercises: [
      {
        id: "fund-xray-1",
        label: "X-ray 1",
        prompt: "White to play and win a rook.",
        fen: "3r2k1/pp3ppp/3q4/8/8/8/PP1Q1PPP/3R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qxd6"],
        line: "Qxd6 Rxd6 Rxd6",
        explanation:
          "<p>1.Qxd6! Rxd6 2.Rxd6. The rook on d1 was looking through your own queen at d6: when the queens come off, it takes the rook.</p>" +
          "<p>1.Qd3? Qxd3 2.Rxd3 Rxd3 and Black uses the same X-ray to win your rook.</p>",
      },
      {
        id: "fund-xray-2",
        label: "X-ray 2",
        prompt: "White to play and win a piece.",
        fen: "r4rk1/pp3ppp/3b4/4q3/3Q4/1P6/PB3PPP/R4RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qxe5"],
        line: "Qxe5 Bxe5 Bxe5",
        explanation:
          "<p>1.Qxe5! Bxe5 2.Bxe5. The bishop on b2 was looking through your queen along the long diagonal: when the queens come off, it takes back on e5 and you are a bishop up.</p>" +
          "<p>1.g3? Qxd4 2.Bxd4 and Black has traded queens first; the chance is gone.</p>",
      },
      {
        id: "fund-xray-3",
        label: "X-ray 3",
        prompt: "White to play and mate in 2.",
        fen: "6k1/pp2pppp/3r4/Q7/7q/8/PPP2PPP/3R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qd8+"],
        line: "Qd8+ Rxd8 Rxd8#",
        explanation:
          "<p>1.Qd8+! Rxd8 2.Rxd8#. The rook on d1 guards d8 through the black rook: when that rook takes your queen it leaves d6, and your rook lands on d8 with mate on the back rank.</p>" +
          "<p>1.Qxa7?? Rxd1# and Black uses your weak back rank instead.</p>",
      },
    ],
  },
  {
    id: "fund-decoy",
    title: "Decoy",
    lesson: [
      "Decoy: lure an enemy piece, often the king, onto a bad square, usually with a sacrifice.",
      "Then strike it there: a fork, a skewer or a mate that wasn't possible a moment ago.",
      "Look for the square where you would like the enemy king or queen to be, and ask if a sacrifice can force it there.",
      "You may also hear the word attraction. It is nearly the same idea: a sacrifice pulls a piece, very often the king, onto a bad square.",
    ],
    exercises: [
      {
        id: "fund-decoy-1",
        label: "Decoy 1",
        prompt: "White to play and win the queen.",
        fen: "7k/pp1q1p1p/8/8/4N3/8/PP3P1P/6RK w - - 0 1",
        sideToMove: "w",
        solution: ["Rg8+"],
        line: "Rg8+ Kxg8 Nf6+ Kg7 Nxd7",
        explanation:
          "<p>1.Rg8+! The rook lures the king to g8. 1...Kxg8 2.Nf6+ and the knight forks the king and the queen. 2...Kg7 3.Nxd7.</p>" +
          "<p>1.Nf6? Qc6+ 2.Rg2 Qxf6 and Black wins the knight.</p>",
      },
      {
        id: "fund-decoy-2",
        label: "Decoy 2",
        prompt: "White to play and win the queen.",
        fen: "rnb4k/pp2q1pp/8/4p1N1/Q7/1P6/PB3PPP/3R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rd8+"],
        line: "Rd8+ Qxd8 Nf7+ Kg8 Nxd8",
        explanation:
          "<p>1.Rd8+! The rook check lures the black queen to d8, where a knight on f7 hits both the king and the queen. 1...Qxd8 (blocking on e8 or f8 runs into mate on the back rank) 2.Nf7+ Kg8 3.Nxd8 and White has won the queen for a rook.</p>" +
          "<p>1.Nf7+? straight away fails: 1...Kg8 and the queen on e7 is not forked. The rook sacrifice has to come first.</p>",
      },
      {
        id: "fund-decoy-3",
        label: "Decoy 3",
        prompt: "White to play and mate in 2.",
        fen: "3r3k/pp2Nppp/1qb5/8/8/3QR3/PP3PPP/6K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qxh7+"],
        line: "Qxh7+ Kxh7 Rh3#",
        explanation:
          "<p>1.Qxh7+! The queen sacrifice drags the king onto the open h-file. 1...Kxh7 2.Rh3# The knight on e7 covers g8 and g6, so the king has no escape. This is Anastasia's mate.</p>" +
          "<p>1.Rh3? is too slow: 1...Rxd3 and Black simply takes the queen.</p>",
      },
    ],
  },
  {
    id: "fund-deflection",
    title: "Deflection",
    lesson: [
      "Deflection: drive a defender away from its job, by attacking it or by making it capture.",
      "Find the enemy piece that holds everything together, such as the only guard of a mating square or of another piece.",
      "Then give it something it must answer. Once it moves, what it was guarding falls.",
    ],
    exercises: [
      {
        id: "fund-deflection-1",
        label: "Deflection 1",
        prompt: "White to play and win a piece.",
        fen: "2r3k1/pp3ppp/1q3n2/8/4P3/3Q4/1PB2PPP/3R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["e5"],
        line: "e5 g6 exf6",
        explanation:
          "<p>1.e5! The queen and bishop aim at h7 together, and the knight on f6 is its only guard. The knight cannot move without allowing Qxh7+. 1...g6 2.exf6 and White wins the knight.</p>" +
          "<p>1.Qd4? Qxd4 2.Rxd4 is only a trade of queens.</p>",
      },
      {
        id: "fund-deflection-2",
        label: "Deflection 2",
        prompt: "White to play and win the queen.",
        fen: "5q1k/ppr2pp1/2n4p/8/6Q1/8/PB3PPP/4R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Re8"],
        line: "Re8 Kh7 Rxf8",
        explanation:
          "<p>1.Re8! The black queen has one job: guarding g7 against Qxg7#. The rook attacks it, so it can either be taken or leave its post. 1...Qxe8 2.Qxg7# is mate, so Black gives up the queen: 1...Kh7 2.Rxf8.</p>" +
          "<p>1.Qxg7+? only trades: 1...Qxg7 2.Bxg7+ Kxg7 and the material stays level.</p>",
      },
      {
        id: "fund-deflection-3",
        label: "Deflection 3",
        prompt: "White to play and win material.",
        fen: "8/p2b2kp/1p3rp1/q7/8/1Q6/PP4PP/2B2RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bh6+"],
        line: "Bh6+",
        explanation:
          "<p>1.Bh6+! The rook on f6 is guarded only by the king. The bishop check pulls the king away: 1...Kxh6 2.Rxf6 and White wins a rook for a bishop. If the king steps back to g8 or h8 instead, White takes the whole rook.</p>" +
          "<p>1.Rxf6? Kxf6 is just a trade, and the position stays level.</p>",
      },
    ],
  },
  {
    id: "fund-clearance",
    title: "Clearance",
    lesson: [
      "Sometimes your own piece is in the way. A clearance move takes it off a square or a line that another of your pieces needs.",
      "The move must come with tempo, usually a check or a capture, so that the opponent has no time to use the pause. Often the piece that gets out of the way is simply given up.",
      "A useful question: \"What would I play if this piece of mine were not there?\" If the answer is mate or a big win, look for a forcing way to remove it.",
    ],
    exercises: [
      {
        // Lichess puzzle 6qVht
        id: "fund-clearance-1",
        label: "Clearance 1",
        prompt: "White to play and mate in two.",
        fen: "r2qr2k/2p2pRp/p1pb1PbQ/3p4/3P4/2N5/PPP2P2/2K5 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxh7+"],
        line: "Rxh7+ Bxh7 Qg7#",
        explanation:
          "<p>The queen would give mate on g7, protected by the f6-pawn, but White's own rook is standing there. 1.Rxh7+! clears the square with check. 1...Bxh7 2.Qg7#, and 1...Kg8 2.Qg7# is no different.</p>" +
          "<p>1.Rxg6? also leaves g7, but without check: 1...Bf4+ 2.Qxf4 fxg6 and the attack is over.</p>",
      },
      {
        // Lichess puzzle 2Vgy8
        id: "fund-clearance-2",
        label: "Clearance 2",
        prompt: "White to play and mate in two.",
        fen: "r1bq1rk1/pp3pp1/1bn4p/4p1N1/4N2P/2PQ4/PP3PP1/R1B1K2R w KQ - 0 1",
        sideToMove: "w",
        solution: ["Nf6+"],
        line: "Nf6+ Qxf6 Qh7#",
        explanation:
          "<p>The queen on d3 looks at h7, where the knight on g5 supports it, but the knight on e4 blocks the diagonal. 1.Nf6+! clears the line with check. 1...Qxf6 2.Qh7#, or 1...Kh8 2.Qh7#.</p>" +
          "<p>1.Nd6? opens the diagonal without check, and Black closes it again at once: 1...e4.</p>",
      },
      {
        // Lichess puzzle 35MX6
        id: "fund-clearance-3",
        label: "Clearance 3",
        prompt: "White to play and win a piece.",
        fen: "6k1/pr3pp1/RbN1p2p/1P1q4/Q7/7P/5PP1/6K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxb6"],
        line: "Rxb6 axb6 Qa8+ Kh7 Qxb7",
        explanation:
          "<p>The white rook blocks its own queen on the a-file. 1.Rxb6! takes the bishop and clears the file. 1...axb6 2.Qa8+ Kh7 3.Qxb7 wins the rook back, and White is a piece up. If 1...Rxb6 2.Ne7+ forks the king and queen.</p>" +
          "<p>1.Qa1? protects the rook but leaves the b5-pawn: 1...Qxb5 and Black attacks both the rook and the knight.</p>",
      },
    ],
  },
  {
    id: "fund-interference",
    title: "Interference",
    lesson: [
      "A queen, rook or bishop protects things along a line. Put a piece on that line and the protection is cut. This is called interference.",
      "It works best when the piece you put in the way also makes a threat, most often against the queen that was doing the protecting. The queen has to move, and what it protected falls.",
      "When a target is protected only from far away, look at the squares between the target and its defender. Can one of your pieces or pawns land there safely?",
    ],
    exercises: [
      {
        // Lichess puzzle 6rCIK
        id: "fund-interference-1",
        label: "Interference 1",
        prompt: "Black to play. The white knight on g6 is protected by the queen. Win it.",
        fen: "r1bq1r2/1p2bpk1/p1p1p1Np/8/3PQ3/4P3/PP3PPP/1BR2RK1 b - - 0 1",
        sideToMove: "b",
        solution: ["f5"],
        line: "f5 Qf3 Kxg6",
        explanation:
          "<p>1...f5! The pawn cuts the diagonal between the white queen and the knight, and it attacks the queen as well. 2.Qf3 Kxg6 and Black is a piece up.</p>" +
          "<p>1...fxg6? takes too early, while the queen is still looking at g6: 2.Qxg6+ Kh8 3.Qh7#.</p>",
      },
      {
        // Lichess puzzle 3FXTN
        id: "fund-interference-2",
        label: "Interference 2",
        prompt: "Black to play and win a piece.",
        fen: "1k3b1r/ppp1p1p1/3rNn1q/1N3Q2/8/3P2Pp/PPP2P1P/R4RK1 b - - 0 1",
        sideToMove: "b",
        solution: ["Rd5"],
        line: "Rd5 Qf3 Rxb5",
        explanation:
          "<p>1...Rd5! The queen on f5 protects the knight on b5 along the 5th rank. The rook steps in between, protected by the knight on f6, and attacks both the queen and the knight. 2.Qf3 Rxb5 wins a piece.</p>" +
          "<p>1...Rxe6? 2.Qxe6 just loses a rook for a knight, and the other knight is safe on b5.</p>",
      },
      {
        // Lichess puzzle 5izCF
        id: "fund-interference-3",
        label: "Interference 3",
        prompt: "White to play and win a piece.",
        fen: "r3r1k1/1pp1bppp/p1n1q3/4p3/4B1n1/2P1B1N1/PP3PPP/R1QR2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bf5"],
        line: "Bf5 Qf6 Bxg4",
        explanation:
          "<p>1.Bf5! The black queen protects the knight on g4 along the diagonal from e6. The bishop lands in between, attacking the queen and the knight, and the knight on g3 protects it. 1...Qf6 2.Bxg4 and White has won a piece.</p>" +
          "<p>1.h3? attacks the knight but gives it time to trade itself off: 1...Nxe3 and the game is level.</p>",
      },
    ],
  },
  {
    id: "fund-zwischenzug",
    title: "Intermediate move",
    lesson: [
      "Before you recapture automatically, look for something stronger first: a check, a capture or a bigger threat played in between. Then recapture.",
      "This in-between move is also called a zwischenzug.",
    ],
    exercises: [
      {
        id: "fund-zwischenzug-1",
        label: "Intermediate move 1",
        prompt: "Black has just taken your queen on d1. White to play and come out ahead.",
        fen: "r5k1/pp4pp/4b3/8/2B5/8/PP3PPP/3q1RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bxe6+"],
        line: "Bxe6+ Kh8 Rxd1",
        explanation:
          "<p>1.Bxe6+! Take the bishop with check before recapturing. 1...Kh8 2.Rxd1 and White is a piece up.</p>" +
          "<p>1.Rxd1? Bxc4 and the material is level.</p>",
      },
      {
        id: "fund-zwischenzug-2",
        label: "Intermediate move 2",
        prompt: "Black has just taken your queen on c3. White to play.",
        fen: "rnb1r1k1/ppp2pp1/7p/8/5B2/2q2N2/PP3PPP/R3R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxe8+"],
        line: "Rxe8+ Kh7 bxc3",
        explanation:
          "<p>1.Rxe8+! Before taking back the queen, grab the rook on e8 with check. Black has no time to save anything: 1...Kh7 2.bxc3 and White is a whole rook up.</p>" +
          "<p>1.bxc3? recaptures at once and gives Black a move: 1...Be6 blocks the e-file, the rook is safe and the position is level.</p>",
      },
      {
        id: "fund-zwischenzug-3",
        label: "Intermediate move 3",
        prompt: "Black has just taken your knight on c3. White to play.",
        fen: "r4rk1/pbpq1p1p/1pn1p1p1/8/3PN3/2b5/PPP1QPPP/R1B2RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Nf6+"],
        line: "Nf6+ Kg7 Nxd7",
        explanation:
          "<p>1.Nf6+! The bishop on c3 will not run away, so first play the knight fork of king and queen. 1...Kg7 2.Nxd7 and White has won the queen for a knight.</p>" +
          "<p>1.bxc3? takes back too soon: 1...f6 shuts out the knight and the chance is gone. The position is level.</p>",
      },
    ],
  },
  {
    id: "fund-loose",
    title: "Loose pieces",
    lesson: [
      "Undefended pieces drop off. Before every move, run a quick blunder check.",
      "What does my opponent's last move threaten? Which pieces, mine and theirs, are undefended?",
      "Look at checks, captures and threats for both sides. When you capture, make sure the piece you rely on for support is not itself under attack.",
      "When your king is in check, find the safest square, not just any square. And before defending passively, look for a counter-attack.",
    ],
    exercises: [
      {
        id: "fund-loose-1",
        label: "Loose piece 1",
        prompt: "White to play and win the rook.",
        fen: "r5k1/2q3pp/8/8/8/8/PP3PPP/3Q2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qd5+"],
        line: "Qd5+ Kf8 Qxa8+",
        explanation:
          "<p>1.Qd5+! The rook on a8 has no defender, and the check attacks the king and the rook together. 1...Kf8 2.Qxa8+ and White is a rook up.</p>" +
          "<p>1.Qb3+? Kh8 and the rook on a8 is not attacked.</p>",
      },
      {
        id: "fund-loose-2",
        label: "Loose piece 2",
        prompt: "White to play and win a piece.",
        fen: "r5k1/p4ppp/1q6/8/7n/3Q4/PP3PPP/2B1R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qe4"],
        line: "Qe4",
        explanation:
          "<p>1.Qe4! The rook on a8 and the knight on h4 are both undefended, and the queen attacks them together along the diagonal and the rank. Black can save only one: 1...Rf8 2.Qxh4.</p>" +
          "<p>1.Bg5? attacks only the knight: 1...Ng6 and it escapes.</p>",
      },
      {
        id: "fund-loose-3",
        label: "Loose piece 3",
        prompt: "White to play and win a piece.",
        fen: "r1bqk2r/ppp2ppp/4p3/8/4n3/2P2N2/PP3PPP/R1BQ1RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qa4+"],
        line: "Qa4+ Bd7 Qxe4",
        explanation:
          "<p>1.Qa4+! The knight on e4 has no defender. The queen checks the king along the diagonal and attacks the knight along the 4th rank. 1...Bd7 2.Qxe4 and White is a piece up.</p>" +
          "<p>1.Re1? attacks the knight without check: 1...Qxd1 2.Rxd1 and the knight is safe.</p>",
      },
    ],
  },
]);

// ── Attacking the king ───────────────────────────────────────────────────

const attack = chapter("fund-attack", 2, "Attacking the king", [
  {
    id: "fund-h7",
    title: "Attacking h7",
    lesson: [
      "After castling short, h7 is guarded only by the king. A queen with a bishop on the b1–h7 diagonal or a knight on g5 aims straight at it.",
      "The usual defender is a knight on f6. If it is the only guard, remove it: capture it, chase it away or deflect it, then mate on h7.",
      "Before taking on h7, count: is it guarded by anything else?",
    ],
    exercises: [
      {
        id: "fund-h7-1",
        label: "Attack on h7 1",
        prompt: "White to play. The knight on f6 is all that guards h7.",
        fen: "5rk1/pp2qppp/5n2/6N1/8/4P2Q/PB3PPP/6K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bxf6"],
        line: "Bxf6 h6 Bxe7",
        explanation:
          "<p>1.Bxf6! removes the only defender of h7. 1...gxf6 2.Qxh7# and 1...Qxf6 2.Qxh7# are both mate.</p>" +
          "<p>1.Bxf6! h6 2.Bxe7 and White is a queen up.</p>" +
          "<p>1.Qxh7+? Nxh7 and the queen is lost: h7 was still guarded.</p>",
      },
      {
        id: "fund-h7-2",
        label: "Attack on h7 2",
        prompt: "White to play and mate in 2.",
        fen: "r4rk1/pp2qppp/2p2n2/3N3Q/8/3B4/PP3PPP/R5K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Nxf6+"],
        line: "Nxf6+ gxf6 Qxh7#",
        explanation:
          "<p>1.Nxf6+! The knight on f6 is the only defender of h7, and it goes with check. 1...gxf6 (or 1...Qxf6) 2.Qxh7# with the bishop on d3 guarding the queen.</p>" +
          "<p>1.Nxe7+ Kh8 wins the queen, but 1.Nxf6+ mates at once. Always look for mate first.</p>",
      },
      {
        id: "fund-h7-3",
        label: "Attack on h7 3",
        prompt: "White to play. Find the classic bishop sacrifice.",
        fen: "r1bq1rk1/pp1n1ppp/2p1p3/3pP3/1b1P4/3B1N2/PPP2PPP/R1BQ1RK1 w - - 0 9",
        sideToMove: "w",
        solution: ["Bxh7+"],
        line: "Bxh7+ Kxh7 Ng5+",
        explanation:
          "<p>9.Bxh7+! The Greek gift: no black knight on f6 guards h7. 9...Kxh7 10.Ng5+ Kg8 11.Qh5 and White threatens Qh7#. Black has to give up the queen for the knight to stop it.</p>" +
          "<p>9.Ng5? first is too slow: 9...g6 closes the b1-h7 diagonal and the attack is over.</p>",
      },
    ],
  },
  {
    id: "fund-g7",
    title: "Attacking g7",
    lesson: [
      "g7 is the king's own square after castling short, and a queen landing there with support is mate.",
      "The support usually comes from a bishop on the long a1–h8 diagonal, or a knight on f5 or h5.",
      "If a single piece guards g7 (often a knight on e8, or the bishop on f8), remove it first.",
    ],
    exercises: [
      {
        id: "fund-g7-1",
        label: "Attack on g7 1",
        prompt: "White to play. The knight on e8 is all that guards g7.",
        fen: "3qnrk1/pp3ppp/8/8/6Q1/8/PB3PPP/4R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxe8"],
        line: "Rxe8",
        explanation:
          "<p>1.Rxe8! removes the guard of g7. 1...Rxe8 2.Qxg7# and 1...Qxe8 2.Qxg7# are mate: the bishop on b2 supports the queen.</p>" +
          "<p>1.Rxe8! Qd1+ 2.Qxd1 Rxe8 and White is simply a piece up.</p>" +
          "<p>1.Qxg7+? Nxg7 and the queen is lost.</p>",
      },
      {
        id: "fund-g7-2",
        label: "Attack on g7 2",
        prompt: "White to play and mate in 2.",
        fen: "rn1r2k1/p2q1p1p/1p4pQ/6B1/8/2N5/PP3PPP/5RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bf6"],
        line: "Bf6 Qd3 Qg7#",
        explanation:
          "<p>1.Bf6! The queen on h6 needs one helper on g7, and the bishop gives it. Black cannot cover g7 in one move, so 2.Qg7# follows next, for example 1...Qd3 2.Qg7#.</p>" +
          "<p>1.Bxd8? wins a rook but lets Black defend: 1...Qxd8 and the queen now covers f6, so there is no mate.</p>",
      },
      {
        id: "fund-g7-3",
        label: "Attack on g7 3",
        prompt: "White to play and mate in 2.",
        fen: "r1q2rk1/pp3p1p/4bPp1/8/8/1B6/PP1Q1PPP/R3R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qh6"],
        line: "Qh6 Bxb3 Qg7#",
        explanation:
          "<p>1.Qh6! A pawn on f6 is a great helper: it guards g7, so the queen only has to reach h6. Nothing can stop 2.Qg7#, for example 1...Bxb3 2.Qg7#.</p>" +
          "<p>1.Bxe6? fxe6 gives Black time to defend g7 with ...Rf7, and there is no mate.</p>",
      },
    ],
  },
  {
    id: "fund-f7",
    title: "Attacking f7",
    lesson: [
      "Before castling, the weakest point in Black's position is f7: only the king guards it.",
      "A bishop on c4 together with the queen or a knight on g5 aims straight at it.",
      "Watch for it in the opening, and when you have the black pieces, don't leave f7 hanging.",
    ],
    exercises: [
      {
        id: "fund-f7-1",
        label: "Attack on f7 1",
        prompt: "White to play and mate in one.",
        fen: "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
        sideToMove: "w",
        solution: ["Qxf7#"],
        line: "Qxf7#",
        explanation:
          "<p>4.Qxf7# The pawn on f7 is guarded only by the king, and the bishop on c4 supports the queen. This is the Scholar's Mate: Black's last move, Nf6, ignored the threat.</p>",
      },
      {
        id: "fund-f7-2",
        label: "Attack on f7 2",
        prompt: "White to play and win a pawn with a double attack.",
        fen: "r1bqk1nr/ppp1bppp/8/4p3/2B1P3/8/PPP2PPP/RNBQK2R w KQkq - 0 7",
        sideToMove: "w",
        solution: ["Qh5"],
        line: "Qh5 g6 Qxe5",
        explanation:
          "<p>7.Qh5! The queen and the bishop on c4 both hit f7, so Qxf7# is threatened, and the queen also attacks the e5 pawn. 7...g6 8.Qxe5 forks the rook on h8 and the pawn on c7, and White stays a pawn up.</p>" +
          "<p>7.Bxf7+? looks tempting but gives up a piece: 7...Kxf7 8.Qh5+ g6 9.Qxe5 Nf6 and Black has a bishop for two pawns.</p>",
      },
      {
        id: "fund-f7-3",
        label: "Attack on f7 3",
        prompt: "White to play and mate in 3.",
        fen: "r2r2k1/pp1b1ppp/2p5/q5N1/2B5/5Q2/PP3PPP/2R3K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qxf7+"],
        line: "Qxf7+ Kh8 Qg8+ Rxg8 Nf7#",
        explanation:
          "<p>1.Qxf7+! f7 is guarded only by the king, and the queen takes it with the knight's support. 1...Kh8 2.Qg8+! (the bishop on c4 guards g8) 2...Rxg8 3.Nf7# a smothered mate.</p>" +
          "<p>1.Bxf7+? lets the king slip away: 1...Kh8 and Black is fine.</p>",
      },
    ],
  },
]);

// ── Strategy ─────────────────────────────────────────────────────────────

const strategy = chapter("fund-strategy", 3, "Strategy", [
  {
    id: "fund-weak",
    title: "Weak squares and outposts",
    lesson: [
      "A weak square (a hole) is a square that the opponent can no longer attack with a pawn, because the pawns that could have guarded it have moved past it or been exchanged. Pawns never move backwards, so a hole stays a hole for the rest of the game.",
      "The best use of a hole is an outpost: put a piece on the weak square and support it with one of your own pawns. A knight loves an outpost in the centre or near the enemy king. It cannot be chased away by a pawn, and from there it attacks squares deep in the opponent's camp. Often the only way for the opponent to get rid of it is to give up a bishop or a rook for it.",
      "Holes next to the king are the most dangerous of all. When a player has pushed the pawn in front of the castled king and has also lost the bishop that guarded those squares, the enemy queen and pieces can land there and threaten mate. A simple attacking plan: spot the weak squares, establish your knight or queen on them, then bring the rest of your pieces to join the attack.",
    ],
    exercises: [
      {
        id: "fund-weak-1",
        label: "Weak squares 1",
        prompt: "White to play and win material.",
        fen: "3r1rk1/1pqnbppp/p2p4/4p3/4P3/2N1B3/PPP1QPPP/2R2RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Nd5"],
        line: "Nd5",
        explanation:
          "<p>1.Nd5! The d5 square is a hole: Black has no c-pawn and the e-pawn has moved past it, so no black pawn can ever attack it, and White's e4 pawn supports the knight there. That is an outpost. From d5 the knight hits the queen on c7 and the bishop on e7, and the queen has no square that still guards e7: 1...Qa5 2.Nxe7+ wins a whole bishop.</p>" +
          "<p>1.Nb5? looks similar, but b5 is not a hole \u2014 the a6 pawn covers it: 1...axb5 and the knight is simply lost.</p>",
      },
      {
        id: "fund-weak-2",
        label: "Weak squares 2",
        prompt: "White to play and mate in two.",
        fen: "r3r1k1/pbq2p1p/1pnp2pB/8/4PQ2/5N2/PPP2PPP/R3R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Qf6"],
        line: "Qf6 Ne5 Qg7#",
        explanation:
          "<p>Black has played ...g6 and no longer has the dark-squared bishop, so f6 and g7 are holes that no black pawn can guard. 1.Qf6! lands on the hole and threatens 2.Qg7#, with the bishop on h6 protecting g7. Black has no defence: 1...Ne5 2.Qg7#.</p>" +
          "<p>1.Ng5? is too slow: 1...Qe7! gets the queen to cover f6 and g7 just in time.</p>",
      },
      {
        id: "fund-weak-3",
        label: "Weak squares 3",
        prompt: "White to play and win material.",
        fen: "r1bq1rk1/pp1nb1pp/2p5/3p1pN1/3P4/2PB4/PPQB1PPP/4RRK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Ne6"],
        line: "Ne6",
        explanation:
          "<p>After ...d5 and ...f5 Black has no d- or f-pawn left behind to cover e6, so it is a permanent hole, and the bishop on c8 is blocked by its own knight. 1.Ne6! jumps into the hole and forks the queen on d8 and the rook on f8 (the knight was attacked by the bishop on e7 anyway). After 1...Qe8 2.Nxf8 White wins the exchange.</p>" +
          "<p>1.Bxf5? grabs a pawn but forgets the knight: 1...Bxg5 and Black is fine.</p>",
      },
    ],
  },
  {
    id: "fund-pawn-breaks",
    title: "Pawn breaks",
    lesson: [
      "A pawn break is a pawn move that attacks one of the opponent's pawns to open up the position. When pawns stand face to face, nothing happens until somebody breaks; the break decides which files and diagonals open and whose pieces get to use them.",
      "Before you break, look at what the break will open. The best breaks open a file or diagonal towards the enemy king, attack a pinned or overloaded piece at the same time, or open a line for your own queen, rook or bishop. If the break gives two threats at once, the opponent often cannot meet both.",
      "Breaks also create passed pawns. When you have more pawns than your opponent on one side of the board, pushing one of them to exchange pawns can leave you with a pawn that nobody can stop. Count first: check that the enemy king is outside the square of the new passed pawn, and break at once before the king can come back.",
    ],
    exercises: [
      {
        id: "fund-break-1",
        label: "Pawn break 1",
        prompt: "White to play and win a piece.",
        fen: "rnbq1rk1/pp3pbp/2pp1np1/6B1/2BPP3/2N2N2/PPP1QPPP/3R1RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["e5"],
        line: "e5",
        explanation:
          "<p>1.e5! is a pawn break: it attacks the d6 pawn and the knight on f6 at the same time. The knight is pinned \u2014 if it moves, Bxd8 takes the queen. 1...Nbd7 2.exf6 wins the knight.</p>" +
          "<p>If 1...dxe5 2.dxe5 the break has opened the d-file: the queen on d8 now faces the rook on d1, and the knight is still attacked.</p>" +
          "<p>1.Bxf6? Qxf6 gives up the pin for nothing, and no piece can be won any more.</p>",
      },
      {
        id: "fund-break-2",
        label: "Pawn break 2",
        prompt: "White to play and win.",
        fen: "7k/p4p2/1p4pp/8/1PP5/6PP/P5K1/8 w - - 0 1",
        sideToMove: "w",
        solution: ["c5"],
        line: "c5 bxc5 bxc5",
        explanation:
          "<p>White has two pawns against one on the queenside. 1.c5! breaks the majority open: 1...bxc5 2.bxc5 and White has a passed c-pawn. Black's king on h8 is outside the pawn's square, so it cannot catch it, and the c-pawn queens.</p>" +
          "<p>1.a4? is too slow: 1...Kg7 and the black king gets close enough to stop the passed pawn when it comes.</p>",
      },
      {
        id: "fund-break-3",
        label: "Pawn break 3",
        prompt: "Black to play and win a piece.",
        fen: "rqb2rk1/1p2bppp/p2pp3/8/2BBP1n1/2N5/PPPQ1PPP/3R1RK1 b - - 0 1",
        sideToMove: "b",
        solution: ["d5"],
        line: "d5 f4 dxc4",
        explanation:
          "<p>1...d5! is a central break with two threats: the pawn attacks the bishop on c4, and moving it opens the b8\u2013h2 diagonal, so the queen threatens mate on h2 (the knight on g4 supports it). White must stop the mate, 2.f4, and then 2...dxc4 wins the bishop.</p>" +
          "<p>1...b5? also attacks the bishop, but 2.Be2 simply retreats, hitting the knight on g4, and nothing is won.</p>",
      },
    ],
  },
]);

// ── Endgames ─────────────────────────────────────────────────────────────

const endgames = chapter("fund-endgames", 4, "Endgames", [
  {
    id: "fund-square",
    title: "The rule of the square",
    lesson: [
      "Can the king catch a passed pawn on its own? Draw a square from the pawn to its promotion square.",
      "If the defending king is inside the square, or can step into it with its move, it catches the pawn. If not, the pawn promotes.",
    ],
    exercises: [
      {
        id: "fund-square-1",
        label: "Rule of the square 1",
        prompt: "White to play. Can you stop the a-pawn?",
        fen: "7k/8/8/4K3/p7/8/8/8 w - - 0 1",
        sideToMove: "w",
        solution: ["Kd4"],
        line: "Kd4",
        explanation:
          "<p>1.Kd4! steps into the square of the pawn (a4, d4, d1, a1). 1...a3 2.Kc3 a2 3.Kb2 and the pawn falls: a draw.</p>" +
          "<p>1.Kf4? a3 2.Ke3 a2 3.Kd2 a1=Q and Black wins.</p>",
      },
      {
        id: "fund-square-2",
        label: "Rule of the square 2",
        prompt: "White to play and win. Can the king catch the h-pawn?",
        fen: "8/8/P4k2/8/8/2K4p/8/8 w - - 0 1",
        sideToMove: "w",
        solution: ["a7"],
        line: "a7",
        explanation:
          "<p>1.a7! The king on c3 is outside the square of the h-pawn (f1\u2013h3), so do not chase it: race instead. 1...h2 2.a8=Q h1=Q 3.Qxh1. The a-pawn queens first, and on a8 the new queen covers the whole long diagonal down to h1.</p>" +
          "<p>1.Kd2? h2 2.a7 h1=Q 3.a8=Q Qxa8 \u2014 the king is one step too slow, and now Black queens first and takes White's queen.</p>",
      },
      {
        id: "fund-square-3",
        label: "Rule of the square 3",
        prompt: "White to play and win. Is the black king inside the square?",
        fen: "8/7K/8/8/6k1/8/P7/8 w - - 0 1",
        sideToMove: "w",
        solution: ["a4"],
        line: "a4",
        explanation:
          "<p>1.a4! A pawn on its starting square can move two squares, so draw its square from the 3rd rank (a3\u2013f3\u2013f8\u2013a8). The king on g4 is outside it, and the double step leaves it behind: 1...Kf5 2.a5 Ke6 3.a6 Kd7 4.a7 Kc7 5.a8=Q.</p>" +
          "<p>1.a3? throws the extra step away: 1...Kf5! 2.a4 Ke4 3.a5 Kd5 4.a6 Kc6 5.a7 Kb7 and the king catches the pawn.</p>",
      },
    ],
  },
  {
    id: "fund-opposition",
    title: "Opposition and key squares",
    lesson: [
      "Opposition: the two kings face each other with one square between them. The side that does not have to move has the opposition, and the other king must give way.",
      "Direct opposition is on the same file or rank; diagonal opposition is on a diagonal.",
      "Key squares: if the attacking king reaches a key square, the pawn promotes whatever the defender does. For a pawn on its 2nd, 3rd or 4th rank, the key squares are the three squares two ranks in front of it.",
      "A waiting move, often a pawn move, hands the move to your opponent when you need them to be the one who gives way.",
    ],
    exercises: [
      {
        id: "fund-opposition-1",
        label: "Opposition: defend",
        prompt: "Black to play and draw.",
        fen: "8/4k3/8/8/4K3/4P3/8/8 b - - 0 1",
        sideToMove: "b",
        solution: ["Ke6"],
        line: "Ke6",
        explanation:
          "<p>1...Ke6! takes the opposition: the kings face each other and White has to move. The white king cannot reach a key square (d5, e5 or f5). Draw.</p>" +
          "<p>1...Kd6? 2.Kf5! and the king is on a key square: White wins.</p>" +
          "<p>1...Kf6? 2.Kd5! and White wins the same way.</p>",
      },
      {
        id: "fund-opposition-2",
        label: "Opposition: attack",
        prompt: "White to play and win.",
        fen: "8/8/8/4k3/8/3K4/4P3/8 w - - 0 1",
        sideToMove: "w",
        solution: ["Ke3"],
        line: "Ke3",
        explanation:
          "<p>1.Ke3! takes the opposition, and Black's king has to give way. 1...Kd5 2.Kf4 and the king reaches f4, a key square of the e2 pawn: it will promote.</p>" +
          "<p>1.Kc3? Ke4 and Black has the opposition: a draw.</p>",
      },
      {
        id: "fund-opposition-3",
        label: "Opposition: diagonal",
        prompt: "White to play and win. Which king move takes the opposition?",
        fen: "8/8/8/1k6/8/8/2PK4/8 w - - 0 1",
        sideToMove: "w",
        solution: ["Kd3"],
        line: "Kd3 Kc5 Kc3",
        explanation:
          "<p>1.Kd3! takes the diagonal opposition: the kings stand on one diagonal with one square (c4) between them, and Black must give way. 1...Kc5 2.Kc3! Now it is the ordinary opposition, and after 2...Kd5 3.Kb4 the white king reaches a key square in front of the pawn and wins.</p>" +
          "<p>1.Kc3? Kc5! Now Black has the opposition: 2.Kb3 Kb5 and White's king gets no further \u2014 a draw.</p>",
      },
    ],
  },
  {
    id: "fund-breakthrough",
    title: "Passed pawns and the breakthrough",
    lesson: [
      "A passed pawn has no enemy pawns in front of it or on the files next to it. Passed pawns must be pushed.",
      "With pawns facing each other, sacrificing one or two of them can create a passed pawn that queens: the pawn breakthrough.",
      "A tip from class: with bishops of opposite colours the endgame is often a draw, even a pawn up.",
    ],
    exercises: [
      {
        id: "fund-breakthrough-1",
        label: "Breakthrough 1",
        prompt: "White to play and win.",
        fen: "6k1/ppp5/8/PPP5/8/8/8/6K1 w - - 0 1",
        sideToMove: "w",
        solution: ["b6"],
        line: "b6 axb6 c6 bxc6 a6",
        explanation:
          "<p>1.b6! axb6 2.c6! bxc6 3.a6 and nothing stops the a-pawn.</p>" +
          "<p>1.b6! cxb6 2.a6! bxa6 3.c6 and this time the c-pawn queens.</p>" +
          "<p>1.a6? bxa6 and Black stops everything.</p>",
      },
      {
        id: "fund-breakthrough-2",
        label: "Breakthrough 2",
        prompt: "White to play and win. Two pawns against one \u2014 make a passed pawn.",
        fen: "8/2p5/8/2PP4/5k2/8/5K2/8 w - - 0 1",
        sideToMove: "w",
        solution: ["d6"],
        line: "d6",
        explanation:
          "<p>1.d6! gives up one pawn so the other gets through: 1...cxd6 2.cxd6 (2.c6 also wins) and the black king on f4 is far outside the square of the new passed pawn. If Black does not take, 1...Ke5 2.dxc7 queens.</p>" +
          "<p>1.c6? Ke5 2.Ke3 Kxd5 3.Kd3 Kxc6 \u2014 the pawns are blocked and the black king simply eats them. Draw.</p>",
      },
      {
        id: "fund-breakthrough-3",
        label: "Breakthrough 3",
        prompt: "White to play and win. Break through on the kingside!",
        fen: "8/5pp1/7p/2k2PPP/8/8/8/K7 w - - 0 1",
        sideToMove: "w",
        solution: ["f6"],
        line: "f6 gxf6 gxh6",
        explanation:
          "<p>1.f6! breaks open Black's pawns. 1...gxf6 2.gxh6 and the h-pawn runs to h8; the black king on c5 is much too far away. (1...hxg5 2.fxg7 queens on g8.)</p>" +
          "<p>1.g6? f6! and all the pawns are locked. Neither side can make progress \u2014 a draw.</p>",
      },
    ],
  },
  {
    id: "fund-queen-pawn",
    title: "Queen against a pawn on the 7th rank",
    lesson: [
      "A queen normally beats a pawn on its 7th rank: it checks until the king has to stand in front of the pawn, then its own king comes closer. Against a b-, d-, e- or g-pawn that works.",
      "An a-, c-, f- or h-pawn can draw when the attacking king is far away. The defending king hides in the corner, and taking the pawn would be stalemate.",
    ],
    exercises: [
      {
        id: "fund-queen-pawn-1",
        label: "Queen vs pawn 1",
        prompt: "Black to play and draw.",
        fen: "8/8/8/8/1Q6/8/1kp5/7K b - - 0 1",
        sideToMove: "b",
        solution: ["Ka1", "Ka2"],
        line: "Ka1",
        explanation:
          "<p>1...Ka1! hides in the corner. 2.Qc3+ Kb1 3.Qb3+ Ka1! and 4.Qxc2 would be stalemate, so White cannot make progress. 1...Ka2 draws the same way.</p>" +
          "<p>1...Kc1? 2.Kg2 and the black king blocks its own pawn: White brings the king and wins.</p>",
      },
      {
        id: "fund-queen-pawn-2",
        label: "Queen vs pawn 2",
        prompt: "White to play and win. Stop the pawn \u2014 and bring the king closer.",
        fen: "3Q4/8/8/8/4K3/8/3pk3/8 w - - 0 1",
        sideToMove: "w",
        solution: ["Qd3+"],
        line: "Qd3+",
        explanation:
          "<p>1.Qd3+! The check guards d1 and the queen is protected by the king, so Black cannot promote. 1...Kd1 2.Ke3! \u2014 the king joins in, and after 2...Kc1 3.Qxd2+ Kb1 mate follows soon.</p>" +
          "<p>1.Qd7? d1=Q 2.Qxd1+ Kxd1 \u2014 the pawn is gone, but so is the queen. Only the kings are left: a draw.</p>",
      },
      {
        id: "fund-queen-pawn-3",
        label: "Queen vs pawn 3",
        prompt: "Black to play and draw. The f-pawn has a hidden resource.",
        fen: "8/8/3K4/8/8/6Q1/5p2/6k1 b - - 0 1",
        sideToMove: "b",
        solution: ["Kh1"],
        line: "Kh1",
        explanation:
          "<p>1...Kh1! goes into the corner. Now 2.Qxf2 is stalemate, and if White does not take, Black threatens to queen. Against a bishop's pawn (c- or f-pawn) the defender can often save the game this way.</p>" +
          "<p>1...Kf1? blocks the pawn and gives White time: 2.Ke5 Ke2 3.Qg4+ Ke1 4.Qe4+ Kf1 and the white king walks up to win the pawn.</p>",
      },
    ],
  },
  {
    id: "fund-stalemate",
    title: "Stalemate tricks",
    lesson: [
      "Stalemate: the side to move has no legal move and is not in check. The game is a draw.",
      "When you are lost, look for it. If your king has no squares and your pawns are blocked, give away your last piece with check.",
    ],
    exercises: [
      {
        id: "fund-stalemate-1",
        label: "Stalemate 1",
        prompt: "Black is about to be mated on g7. Black to play and save the game.",
        fen: "7k/5Q1p/7P/PP6/8/8/2q5/7K b - - 0 1",
        sideToMove: "b",
        // Every check draws: the queen can always end it with a sacrifice.
        solution: ["Qg2+", "Qh2+", "Qc6+", "Qe4+", "Qc1+", "Qb1+", "Qd1+"],
        line: "Qg2+",
        explanation:
          "<p>1...Qg2+! 2.Kxg2 and Black has no legal move: the king has no squares and the h7 pawn is blocked. Stalemate. 1...Qh2+ 2.Kxh2 works the same way.</p>" +
          "<p>Any other check draws too: White's king can never hide, and whenever it comes close the queen gives itself up for stalemate. For example 1...Qe4+ 2.Kg1 Qg2+ 3.Kxg2.</p>" +
          "<p>A quiet move loses: 1...Qc3? 2.Qg7#.</p>",
      },
      {
        id: "fund-stalemate-2",
        label: "Stalemate 2",
        prompt: "Black to play and draw. Black is lost \u2014 unless the king has no moves.",
        fen: "k2r4/p7/P7/4B3/2Q5/8/5PPP/6K1 b - - 0 1",
        sideToMove: "b",
        solution: ["Rd1+"],
        line: "Rd1+ Qf1 Rxf1+ Kxf1",
        explanation:
          "<p>1...Rd1+! 2.Qf1 (forced) Rxf1+ 3.Kxf1 \u2014 stalemate! Black's king cannot move (b8 is covered by the bishop, b7 by the pawn) and the a7-pawn is blocked. The rook got rid of itself on purpose.</p>" +
          "<p>1...Rb8? 2.Qe4+ Rb7 3.axb7# \u2014 leaving the rook on the board loses.</p>",
      },
      {
        id: "fund-stalemate-3",
        label: "Stalemate 3",
        prompt: "White to play and draw. White's king has no moves \u2014 use it!",
        fen: "8/5R2/p7/1q6/6k1/7p/5b1P/7K w - - 0 1",
        sideToMove: "w",
        solution: ["Rf4+"],
        line: "Rf4+",
        explanation:
          "<p>1.Rf4+! The white king is stuck on h1, so the rook only has to disappear to make stalemate. 1...Kxf4 is stalemate at once, and if the king runs, the rook keeps checking: 1...Kh5 2.Rf5+ Qxf5 is stalemate too. A rook that cannot be taken safely is called a desperado.</p>" +
          "<p>1.Rxf2? grabs a piece but loses: 1...Qb1+ 2.Rf1 Qxf1#.</p>",
      },
    ],
  },
]);

// ── Calculation ──────────────────────────────────────────────────────────

const calculation = chapter("fund-calculation", 5, "Calculation", [
  {
    id: "fund-candidates",
    title: "Checks, captures, threats",
    lesson: [
      "Good calculation starts with choosing what to calculate. The moves worth a look are called candidate moves. Pick two or three before you go deep into any of them.",
      "To find them, go through the forcing moves in order: every check, every capture, every threat. They leave the opponent few replies, so they are the easiest to calculate and the most likely to win something.",
      "Do not reject a check or a capture just because it loses a piece at first. Look one move further: what is my next check, capture or threat after that?",
    ],
    exercises: [
      {
        // Lichess puzzle 0rYtR
        id: "fund-candidates-1",
        label: "Candidate moves 1",
        prompt: "White to play and win the queen. Look at the checks first, then for a threat.",
        fen: "2krr3/pppn1ppp/8/8/2qPN3/4P3/P5PP/1R1Q1RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Nd6+"],
        line: "Nd6+ cxd6 Rc1",
        explanation:
          "<p>White has one check, and it is the key. 1.Nd6+! forks the king and queen, so Black must take: 1...cxd6. Now the c-file is open, and the threat comes: 2.Rc1 pins the queen to the king. If 1...Kb8 2.Nxc4.</p>" +
          "<p>1.Rc1? plays the threat first, while the c-file is still closed behind the queen: 1...Qe6 and she walks away.</p>",
      },
      {
        // Lichess puzzle 3BR1A
        id: "fund-candidates-2",
        label: "Candidate moves 2",
        prompt: "White to play and win the queen.",
        fen: "3r1rk1/pp3pp1/2ppb2p/8/P3q3/1B1R2RP/1PQ2PP1/6K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxg7+"],
        line: "Rxg7+ Kxg7 Rg3+",
        explanation:
          "<p>1.Rxg7+! A capture with check that seems to lose a rook. Look one move further: 1...Kxg7 2.Rg3+ is check again, and it uncovers the white queen's attack on e4. Black must answer the check and loses the queen.</p>" +
          "<p>1.Rge3? makes a threat, but it is not forcing enough. The queen has a safe square: 1...Qf5.</p>",
      },
      {
        // Lichess puzzle 1BMTp
        id: "fund-candidates-3",
        label: "Candidate moves 3",
        prompt: "White to play and win material.",
        fen: "2r2rk1/p3p1bp/1p4p1/3qPb2/3N4/4B2P/PP1Q2P1/R3R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Nxf5"],
        line: "Nxf5 Qxd2 Nxe7+",
        explanation:
          "<p>1.Nxf5! takes a bishop and uncovers the queens. After 1...Qxd2 do not take back at once. Look at the checks: 2.Nxe7+ wins a pawn first. After 2...Kf7 3.Bxd2 White is a piece ahead, and if 3...Kxe7 4.Bb4+ hits the rook on f8 too.</p>" +
          "<p>1.Qe2? moves the queen to safety and misses the capture: 1...Bxe5 and Black has won a pawn. In the main line, 1.Nxf5 Qxd2 2.Bxd2? Rxf5 also throws the piece away.</p>",
      },
    ],
  },
  {
    id: "fund-calculate",
    title: "Calculating a line",
    lesson: [
      "Once you have a candidate move, follow it: my move, the best reply, my next move. Keep going as long as there are checks, captures or big threats. Stop when the position is quiet.",
      "Always look for the opponent's best reply, not the one you are hoping for. If there are two sensible replies, check both.",
      "Each of these puzzles is three moves long. Try to see the whole line, and the final position, before you touch a piece.",
    ],
    exercises: [
      {
        // Lichess puzzle 56UHs
        id: "fund-calculate-1",
        label: "Calculating 1",
        prompt: "White to play and win material. See all three moves first.",
        fen: "r1b2rk1/pp4p1/2p1p2p/3nN3/3P2Pq/2P2Q1P/PP3P1K/R4R2 w - - 0 1",
        sideToMove: "w",
        solution: ["Qxf8+"],
        line: "Qxf8+ Kxf8 Ng6+ Kg8 Nxh4",
        explanation:
          "<p>1.Qxf8+! Kxf8 2.Ng6+ The point: the king was pulled onto f8, where the knight forks it with the queen on h4. 2...Kg8 3.Nxh4 and White has won a rook for nothing.</p>" +
          "<p>1.Ng6? plays the fork in the wrong order: 1...Rxf3 2.Nxh4 Rf6 and it is Black who has the extra piece.</p>",
      },
      {
        // Lichess puzzle 50TB6
        id: "fund-calculate-2",
        label: "Calculating 2",
        prompt: "White to play and win material. See all three moves first.",
        fen: "2r1q1k1/5Rbp/4p1p1/3pr3/6P1/2P2QNP/5RK1/8 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxg7+"],
        line: "Rxg7+ Kxg7 Qf6+ Kg8 Qxe5",
        explanation:
          "<p>1.Rxg7+! removes the bishop that protects both f6 and e5. 1...Kxg7 2.Qf6+ forks the king and the rook on e5. 2...Kg8 3.Qxe5 and White has won a bishop and a rook for one rook: a piece up.</p>" +
          "<p>1.Rf8+? is a check too, but it leads nowhere: 1...Qxf8 and White has lost a rook.</p>",
      },
      {
        // Lichess puzzle 4PyHj
        id: "fund-calculate-3",
        label: "Calculating 3",
        prompt: "White to play and win material. See all three moves first.",
        fen: "1k1r4/p3q1pp/1pQ2p2/r7/8/3bP3/3N1PPP/1R1R2K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxb6+"],
        line: "Rxb6+ axb6 Qxb6+ Ka8 Qxa5+",
        explanation:
          "<p>1.Rxb6+! axb6 2.Qxb6+ The king has lost its pawns, and the queen checks while attacking the rook on a5. 2...Ka8 3.Qxa5+ wins it back with another check, and Black's bare king will not survive.</p>" +
          "<p>1.Rb3? attacks the bishop, but Black gets time to swap queens: 1...Qd6 and the attack is gone.</p>",
      },
    ],
  },
  {
    id: "fund-evaluate",
    title: "Judging the final position",
    lesson: [
      "A line is only as good as the position at the end of it. When the checks and captures run out, stop and ask who is better.",
      "Count the material first. Count what each side has left on the board, not what was taken along the way. A quick guide: pawn 1, knight 3, bishop 3, rook 5, queen 9.",
      "Then check two more things. Is my king safe? And does the opponent have a strong move that I stopped too early to see?",
    ],
    exercises: [
      {
        // Lichess puzzle 1MssA
        id: "fund-evaluate-1",
        label: "Final position 1",
        prompt: "White to play. Find the line that ends with extra material.",
        fen: "r2q1rk1/ppp1bppp/4b3/8/2Q2Bn1/2N2N2/PP3PPP/R3R1K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxe6"],
        line: "Rxe6 fxe6 Qxe6+ Kh8 Qxg4",
        explanation:
          "<p>1.Rxe6! gives a rook for a bishop, but keep going: 1...fxe6 2.Qxe6+ checks the king and attacks the knight on g4. 2...Kh8 3.Qxg4. Now count: White gave a rook (5) and got a bishop, a knight and a pawn (7), and the white king is safe.</p>" +
          "<p>1.Qxc7? wins a pawn for a moment, but 1...Qxc7 2.Bxc7 Rac8 brings Black's pieces to life, and the game is about level.</p>",
      },
      {
        // Lichess puzzle 2ld5Z
        id: "fund-evaluate-2",
        label: "Final position 2",
        prompt: "White to play. Find the line that ends with an extra piece.",
        fen: "3r4/p3R2p/2p3pk/3n4/4N3/1BP4q/PP3P1P/R5K1 w - - 0 1",
        sideToMove: "w",
        solution: ["Rxh7+"],
        line: "Rxh7+ Kxh7 Ng5+ Kh6 Nxh3",
        explanation:
          "<p>1.Rxh7+! Kxh7 2.Ng5+ forks the king and queen. 2...Kh6 3.Nxh3. Count what is left: White has a rook, bishop and knight, Black has a rook and knight. White is a clear piece ahead.</p>" +
          "<p>1.Bxd5? Rxd5 swaps a pair of pieces and leaves the black queen on the board, close to White's king. The big chance is gone.</p>",
      },
      {
        // Lichess puzzle 1jB8T
        id: "fund-evaluate-3",
        label: "Final position 3",
        prompt: "Everything can be taken. Black to play and count to the end.",
        fen: "r2q1rk1/pbp1npbp/1p4p1/2n5/4N3/2P1PNB1/PPQ1BPPP/3R1RK1 b - - 0 1",
        sideToMove: "b",
        solution: ["Bxe4"],
        line: "Bxe4 Rxd8 Bxc2 Rxa8 Rxa8",
        explanation:
          "<p>1...Bxe4! ignores the attack on the queen, because the bishop attacks White's queen too. 2.Rxd8 Bxc2 3.Rxa8 Rxa8. Now count: the queens are gone, one pair of rooks is gone, and Black has four minor pieces against three. Black is a piece up.</p>" +
          "<p>1...Nxe4? takes with the wrong piece. It does not attack the queen, so 2.Rxd8 simply wins Black's queen.</p>",
      },
    ],
  },
  {
    id: "fund-blunder-check",
    title: "Blunder prevention",
    lesson: [
      "Most games are lost by one bad move, not by a deep plan. A short check before every move prevents most of them.",
      "Imagine your move has been played, then look at the board from the other side. What checks does the opponent have now? What captures? What threats?",
      "This matters most when you are in check or under attack, because the first legal move you see is often not the safe one. List all the legal answers, then test each one.",
    ],
    exercises: [
      {
        // Lichess puzzle 6E8ld
        id: "fund-blunder-check-1",
        label: "Blunder check 1",
        prompt: "You are in check. Find the only square that keeps the win.",
        fen: "3r1rk1/pp3ppp/4p2P/4P1Q1/2pq4/5B2/P4KP1/R7 w - - 0 1",
        sideToMove: "w",
        solution: ["Kg3"],
        line: "Kg3 Qxe5+ Qxe5",
        explanation:
          "<p>White threatens mate on g7, so the king needs a square where Black has no useful check. 1.Kg3! leaves Black nothing better than 1...Qxe5+ and then 2.Qxe5 wins the queen.</p>" +
          "<p>1.Kf1? looks just as good, but test Black's checks: 1...Qd3+ 2.Kg1 Qg6 and the queen has come back with tempo to guard g7.</p>",
      },
      {
        // Lichess puzzle 6K9rN
        id: "fund-blunder-check-2",
        label: "Blunder check 2",
        prompt: "You are in check. Where does the king escape the checks?",
        fen: "8/k2bQ3/p3p2P/3pPq2/2pP4/2P5/P4KP1/8 w - - 0 1",
        sideToMove: "w",
        solution: ["Kg1"],
        line: "Kg1 Qb1+ Kh2",
        explanation:
          "<p>1.Kg1! Black has one more check, 1...Qb1+, and after 2.Kh2 the checks are over. White then takes the bishop on d7 with check or pushes the h-pawn.</p>" +
          "<p>1.Ke3? walks into an endless series of checks: 1...Qe4+ 2.Kf2 Qf4+ and it is a draw. 1.Kg3? Qg6+ is a draw as well.</p>",
      },
      {
        // Lichess puzzle 4og6A
        id: "fund-blunder-check-3",
        label: "Blunder check 3",
        prompt: "White wants to mate on g7. Play it, but check Black's best check first.",
        fen: "2r1r1k1/1bq2p2/p4Qp1/1p2n3/4p3/2P5/P1P3PP/1RB2RK1 w - - 0 1",
        sideToMove: "w",
        solution: ["Bh6"],
        line: "Bh6 Qc5+ Kh1 Qf8 Bxf8",
        explanation:
          "<p>1.Bh6! threatens mate on g7. Before playing it, look at Black's checks: 1...Qc5+ 2.Kh1 and no useful check is left. Black can only give up the queen: 2...Qf8 3.Bxf8.</p>" +
          "<p>1.Bf4? attacks the knight but allows that same check at a bad moment: 1...Qc5+ 2.Kh1 Ng4 and White's own queen is attacked. The attack is over.</p>",
      },
    ],
  },
]);

export const fundamentalsChapters: Chapter[] = [tactics, attack, strategy, endgames, calculation];
