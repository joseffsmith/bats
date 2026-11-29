// Tank — Domed turret on a tracked hull: short heavy barrel, hatch, antenna, headlight.
//
// 40×40, facing right, body only — the bake adds the dark outline and light rim
// (outline.ts). Team cells 1–6 run dark→bright; x/w are the ground shadow / wake.

import type { PixelGrid } from '../types';

export const tank: PixelGrid = [
  '........................................',
  '.........We.............................',
  '..........F.............................',
  '...........F............................',
  '............F...........................',
  '............F...3.......................',
  '.............F333334....................',
  '.............22222244444................',
  '..............65456665444..........NEEE.',
  '.............6666666664444....EFFFGGEEEE',
  '.............5666666654443FFFGGGGGGGEEEE',
  '............5555555544442GGGGGGGGFFNEEE.',
  '..........66544444444443EGGGFFNEEEEE....',
  '........66665444444444332EEEEFGG........',
  '.......6666644444444433332245555........',
  '.......66666544444433333333555555.......',
  '.......66666654444333333345555555.......',
  '......6666666655443333445555555555......',
  '......6666655555555555555555555555......',
  '.....565555555555555555555555555555.....',
  '....33333333333333333333333333333333....',
  '....333333333333333333333333333334We....',
  '...222222222222222222222222222222GWe2...',
  '...2222222222222222222222222222222G32...',
  '...2222222222222222222222222222222222...',
  '...1112222222222222222222222222222111...',
  '....MMEEEEEEEEEEEEEEEEEEEEEEEEEEEEMM....',
  '....MMMFGFMMNGFEMMFGFMMNGFEMMFGFMMMM....',
  '....MMGGGGFNHGGGEGGGGFNHGGGEGGGGFMMM....',
  '...MMEGGEFGGGNNGFGGEFGGGNNGFGGEFGMMMM...',
  '....MEGGEFGGGNNGFGGEFGGGNNGFGGEFGMMM....',
  '....MMFGGGFEGGGFFFGGGFEGGGFFFGGGFMMM....',
  '....MMMNFNMMEFFEMMNFNMMEFFEMMNFNMMMM....',
  '.....MMMMMMMMMMMMMMMMMMMMMMMMMMMMMM.....',
  '...xxxxxMMMMMMMMMMMMMMMMMMMMMMMMxxxxx...',
  '...xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx...',
  '......xxxxxxxxxxxxxxxxxxxxxxxxxxxx......',
  '................xxxxxxxx................',
  '........................................',
  '........................................',
];
