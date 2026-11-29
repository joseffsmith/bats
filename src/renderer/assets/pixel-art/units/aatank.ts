// Aatank — Tracked anti-air mount: twin barrels raised steeply, radar dish.
//
// 40×40, facing right, body only — the bake adds the dark outline and light rim
// (outline.ts). Team cells 1–6 run dark→bright; x/w are the ground shadow / wake.

import type { PixelGrid } from '../types';

export const aatank: PixelGrid = [
  '.............................EE.........',
  '............................EGF..EE.....',
  '...........................EFGE.EGF.....',
  '..........................EFGN.EFGE.....',
  '.........HG...............FFN.EFGN......',
  '......HGGGGGGG...........FFF..FFN.......',
  '.......GGGGGG...........NFFE.FFF........',
  '.........FF............EGFE.NFFE........',
  '.........FF...........EGGE.EGFE.........',
  '.........FF....555555444442GGE..........',
  '.........FF...5666666654444GE...........',
  '.........FF..556666666544443............',
  '.........FF..555555554444443............',
  '.........FF..554444444444333............',
  '........6GG665444444444433336666........',
  '........655664444444443333335555........',
  '.......66666654444444333333455555.......',
  '......6666666544444333333335555555......',
  '......6666665554443333333455555555......',
  '.....565555555555555555555555555555.....',
  '....33333333333333333333333333333333....',
  '....333333333333333333333333333333ee....',
  '...2222222222222222222222222222224We2...',
  '...2222222222222222222222222222222G32...',
  '...2222222222222222222222222222222222...',
  '...1112222222222222222222222222222111...',
  '....MMEEEEEEEEEEEEEEEEEEEEEEEEEEEEMM....',
  '....MMMFFNMMMFFNMMEFFEMMNFFMMMFFNMMM....',
  '....MMGGGGFMGGGGNEGGGGEFHGGGMGGGGFMM....',
  '...MMMGGGGGNGGNGFFGFFGNGGNFGEGGGGGMMM...',
  '....MMGGEFFNGGNGFFGFFGNGGNFGEGGEFFMM....',
  '....MMFGGGNMGGGFEEGGGFMNGGGFMFGGGNMM....',
  '....MMMNFEMMMNNEMMENNMMMEFNMMMNFEMMM....',
  '.....MMMMMMMMMMMMMMMMMMMMMMMMMMMMMM.....',
  '....xxxxMMMMMMMMMMMMMMMMMMMMMMMMxxxx....',
  '...xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx...',
  '....xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx....',
  '.........xxxxxxxxxxxxxxxxxxxxxx.........',
  '........................................',
  '........................................',
];
