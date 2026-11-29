// Artillery — Tracked howitzer: boxy turret, long barrel raised for indirect fire.
//
// 40×40, facing right, body only — the bake adds the dark outline and light rim
// (outline.ts). Team cells 1–6 run dark→bright; x/w are the ground shadow / wake.

import type { PixelGrid } from '../types';

export const artillery: PixelGrid = [
  '...................................EEE..',
  '..................................EEEEE.',
  '.................................FFEEEEE',
  '...............................NFGGFEEE.',
  '.............................EFGGGGNEE..',
  '...........................EFGGGGFEE....',
  '..........................NGGGGFEEE.....',
  '........................EFGGGFEEE.......',
  '......................EFGGGGNEE.........',
  '.........5555555444443GGGGFEE...........',
  '........56666666654444GGFEEFFF..........',
  '.......5566666666544444EENFFF...........',
  '.......5555555555444443NFFF.............',
  '.......5554444444444333FF...............',
  '.......5543334444443333.................',
  '.......44JJJJ4444433333.................',
  '.......44JJJJ444333333366666666.........',
  '.......444444443333333366555555.........',
  '.......5444443333333335555555555........',
  '......665444333333333555555555555.......',
  '.....46655555555555555555555555554......',
  '.....33333333333333333333333333333......',
  '....3333333333333333333333333333333.....',
  '....2222222222222222222222222222222.....',
  '...222222222222222222222222222222222....',
  '...222222222222222222222222222222222....',
  '.....MNNNNNNNNNNNNNNNNNNNNNNNNNNNM......',
  '.....MMMMMMMMMMMMMMMMMMMMMMMMMMMMM......',
  '....MMMGGGFMMMGGGFMMMGGGFMMMGGGFMMM.....',
  '....MMFGGGGNMFGGGGNMFGGGGNMFGGGGNMM.....',
  '....MMFGGEGFMFGGEGFMFGGEGFMFGGEGFMM.....',
  '....MMNGGFGEMNGGFGEMNGGFGEMNGGFGEMM.....',
  '.....MMFGFNMMMFGFNMMMFGFNMMMFGFNMM......',
  '......MMMMMMMMMMMMMMMMMMMMMMMMMMM.......',
  '....xxxxMMMMMMMMMMMMMMMMMMMMMMMxxxxx....',
  '...xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx...',
  '....xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx....',
  '.........xxxxxxxxxxxxxxxxxxxxxx.........',
  '........................................',
  '........................................',
];
