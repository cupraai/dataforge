import { art, type PixelRows } from "./stage";

// What the buddy meets in its plays, drawn in the color keys of ./stage.

export const HAMMER = art(`
  oooooo............
  ogGGko............
  ogGGkoooooooooooo.
  ogGGknnnnnnnnnnnNo
  ogGGkoooooooooooo.
  ogGGko............
  oooooo............
`);
export const HAMMER_UP = art(`
  ....oo........
  ...ogGo.......
  ..ogGGGo......
  .ogGGGko......
  ogGGGkno......
  .oGGkoonno....
  ..oko..onno...
  ...o....onno..
  .........onno.
  ..........onNo
  ...........oo.
`);
export const PARTY_HAT = art(`
  ....z....
  ...zyz...
  ....o....
  ...oho...
  ...oxo...
  ..ohhxo..
  ..oxhho..
  .ohhxhho.
  .ooooooo.
`);
export const NIGHTCAP = art(`
  .....oooooo......
  ...oovvvvvvoo....
  ..ovvvvvVVvvvoo..
  .ovvvvVVooVvvvvo.
  .ovvVVvo..ooVvvo.
  ollllllllo..ooolo
  oLLLLLLLLo...olllo
  .oooooooo.....olo
  ...............o.
`);
export const HEADBAND_KNOT = [
  art(`
    rr..
    .Rrr
    rR..
    .r..
  `),
  art(`
    r...
    .Rr.
    rRrr
    r...
  `),
];
export const BUTTERFLY = [
  art(`
    hhh...hhh
    hpph.hpph
    hhphohphh
    .hhhohhh.
    .vpvovpv.
    .vv...vv.
  `),
  art(`
    ...hh....
    ..hpph...
    ..hphh...
    ..hhho...
    ..vpvo...
    ...vv....
  `),
];
export const CAMERA = art(`
  ...oooo.....
  .oogGGgoooo.
  okkkkkkkkkko
  oGGooooGGGGo
  oGoIiioGGGGo
  oGoiIIoGGGGo
  okkooookkkko
  oooooooooooo
`);
/** The 6×5 pixels of each photo; "blank" is still undeveloped. */
export const PICTURE = {
  blank: ["GGGGGG", "GGGGGG", "GkGGkG", "GkkkkG", "GGGGGG"],
  hills: ["iiiizi", "iiiiii", "ieiiie", "eeeiee", "EEeeEE"],
  sunset: ["yyhhhh", "fzzfhh", "fzzfff", "VVVVVV", "vVvVvV"],
  face: ["VnnnnV", "nttttn", "notton", "ntpptn", "VhhhhV"],
  buddy: ["zzzzzz", "aaaaaa", "zaoaoa", "zzbbbb", "zzddzd"],
};
export type Picture = keyof typeof PICTURE;
/** A photo with its white frame, 8×8. */
export function photo(picture: Picture): PixelRows {
  return ["oooooooo", ...PICTURE[picture].map((row) => `o${row}o`), "ollllllo", "oooooooo"];
}
export const SLATE = art(`
  oooooooooooooooo
  okkkkkkkkkkkkkko
  oklllllkkkllllko
  okkkkkkkkkkkkkko
  oklllkklllllkkko
  okkkkkkkkkkkkkko
  .oooooooooooooo.
`);
export const FEATHER = art(`
  .....lll
  ...lllLl
  ..lLlLl.
  .llLLl..
  .lLll...
  G.l.....
`);
export const FOLDER_BACK = art(`
  .oooooo...........
  oXXXXXXo..........
  oXXXXXXXoooooooooo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  oXXXXXXXXXXXXXXXXo
  .oooooooooooooooo.
`);
export const FOLDER_FRONT = art(`
  .oooooooooooooooo.
  ozzzzzzzzzzzzzzzzo
  oxxxxxxxxxxxxxxxxo
  oxxxxxxxxxxxxxxxxo
  oxxxxxxxxxxxxxxxxo
  oxxxxxxxxxxxxxxxxo
  oxxxxxxxxxxxxxxxxo
  .oooooooooooooooo.
`);
// The front flap leaning towards the viewer while the folder is open.
export const FOLDER_OPEN = art(`
  .oooooooooooooooooo.
  ozzzzzzzzzzzzzzzzzzo
  oxxxxxxxxxxxxxxxxxxo
  .oxxxxxxxxxxxxxxxxo.
  .oxxxxxxxxxxxxxxxxo.
  ..oooooooooooooooo..
`);
export const MOTH = [
  art(`
    T.....T
    tT.o.Tt
    tTToTTt
    .tToTt.
    ...n...
  `),
  art(`
    .......
    ..ToT..
    .TToTT.
    tTTnTTt
    tt...tt
  `),
];
export const TUMBLEWEED = art(`
  ...nnTnn...
  ..T.n..TTn.
  .n.TnTn..Tn
  n.n..n.Tn.T
  nT..nNn..nn
  n.nTN.NTn.n
  nn.n..nn.Tn
  T.nTTn..n.n
  .n..nTnn.T.
  .nTn..T.nn.
  ...nnTnn...
`);
export const STAMP = art(`
  ...oooo...
  ..onnnNo..
  ..onnnNo..
  ...onNo...
  ...onNo...
  .oooooooo.
  onnnnnnnNo
  oNNNNNNNNo
  .rrrrrrrr.
`);
export const LENS = art(`
  ...ooooo...
  .ooGGGGGoo.
  .oGiiiiiGo.
  oGiiiiiiiGo
  oGiiiiiiiGo
  oGiiiiiiiGo
  oGiiiiiiiGo
  oGiiiiiiiGo
  .oGiiiiiGo.
  .ooGGGGGoo.
  ...ooooo...
`);
export const CAT_LOAF = art(`
  .o...o............
  ojo.ojo..ooooo....
  ojjojjjoojjjjjoo..
  ojjjjjjojjJjjJjjo.
  ojoojoojjjJjjJjjjo
  ojjjpjjojjjjjjjjjo
  .oojjoojjjjjjjjjo.
  ...ooooooooooooo..
`);
export const PENCIL = art(`
  .......oo
  ......orro
  .....oxxro
  ....oxXxo.
  ...oxXxo..
  ..oxXxo...
  .otxxo....
  .otto.....
  ooo.......
`);
export const NOTE = art(`
  ..aa.
  ..a.a
  ..a..
  aaa..
  aa...
`);
