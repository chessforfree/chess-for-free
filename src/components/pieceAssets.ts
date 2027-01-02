import cburnett_wK from '../assets/cburnett/wK.svg';
import cburnett_wQ from '../assets/cburnett/wQ.svg';
import cburnett_wR from '../assets/cburnett/wR.svg';
import cburnett_wB from '../assets/cburnett/wB.svg';
import cburnett_wN from '../assets/cburnett/wN.svg';
import cburnett_wP from '../assets/cburnett/wP.svg';
import cburnett_bK from '../assets/cburnett/bK.svg';
import cburnett_bQ from '../assets/cburnett/bQ.svg';
import cburnett_bR from '../assets/cburnett/bR.svg';
import cburnett_bB from '../assets/cburnett/bB.svg';
import cburnett_bN from '../assets/cburnett/bN.svg';
import cburnett_bP from '../assets/cburnett/bP.svg';

import chessnut_wK from '../assets/chessnut/wK.svg';
import chessnut_wQ from '../assets/chessnut/wQ.svg';
import chessnut_wR from '../assets/chessnut/wR.svg';
import chessnut_wB from '../assets/chessnut/wB.svg';
import chessnut_wN from '../assets/chessnut/wN.svg';
import chessnut_wP from '../assets/chessnut/wP.svg';
import chessnut_bK from '../assets/chessnut/bK.svg';
import chessnut_bQ from '../assets/chessnut/bQ.svg';
import chessnut_bR from '../assets/chessnut/bR.svg';
import chessnut_bB from '../assets/chessnut/bB.svg';
import chessnut_bN from '../assets/chessnut/bN.svg';
import chessnut_bP from '../assets/chessnut/bP.svg';

import merida_wK from '../assets/merida/wK.svg';
import merida_wQ from '../assets/merida/wQ.svg';
import merida_wR from '../assets/merida/wR.svg';
import merida_wB from '../assets/merida/wB.svg';
import merida_wN from '../assets/merida/wN.svg';
import merida_wP from '../assets/merida/wP.svg';
import merida_bK from '../assets/merida/bK.svg';
import merida_bQ from '../assets/merida/bQ.svg';
import merida_bR from '../assets/merida/bR.svg';
import merida_bB from '../assets/merida/bB.svg';
import merida_bN from '../assets/merida/bN.svg';
import merida_bP from '../assets/merida/bP.svg';

import { publicAssetUrl } from '../utils/assets';

export type PieceSetId = 'chessnut' | 'merida' | 'cburnett';

export const DEFAULT_PIECE_SET: PieceSetId = 'chessnut';

export interface PieceSetMeta {
  readonly id: PieceSetId;
  readonly name: string;
  readonly subtitle: string;
  readonly author: string;
  readonly license: string;
  readonly sourceUrl: string;
}

export const PIECE_SET_CATALOG: readonly PieceSetMeta[] = [
  {
    id: 'chessnut',
    name: 'Chessnut',
    subtitle: 'Crisp modern tournament geometry',
    author: 'Alexis Luengas',
    license: 'Apache-2.0',
    sourceUrl: 'https://github.com/LexLuengas/chessnut-pieces',
  },
  {
    id: 'merida',
    name: 'Merida',
    subtitle: 'Classic sculpted Staunton style',
    author: 'Armando Hernandez Marroquin',
    license: 'GPLv2+',
    sourceUrl: 'https://github.com/lichess-org/lila/tree/master/public/piece/merida',
  },
  {
    id: 'cburnett',
    name: 'Cburnett',
    subtitle: 'Clean high-legibility standard',
    author: 'Colin M. L. Burnett',
    license: 'GPLv2+',
    sourceUrl: 'https://github.com/lichess-org/lila/tree/master/public/piece/cburnett',
  },
];

export const CBURNETT_PIECE_URLS: Readonly<Record<string, string>> = {
  wK: cburnett_wK,
  wQ: cburnett_wQ,
  wR: cburnett_wR,
  wB: cburnett_wB,
  wN: cburnett_wN,
  wP: cburnett_wP,
  bK: cburnett_bK,
  bQ: cburnett_bQ,
  bR: cburnett_bR,
  bB: cburnett_bB,
  bN: cburnett_bN,
  bP: cburnett_bP,
};

export const CHESSNUT_PIECE_URLS: Readonly<Record<string, string>> = {
  wK: chessnut_wK,
  wQ: chessnut_wQ,
  wR: chessnut_wR,
  wB: chessnut_wB,
  wN: chessnut_wN,
  wP: chessnut_wP,
  bK: chessnut_bK,
  bQ: chessnut_bQ,
  bR: chessnut_bR,
  bB: chessnut_bB,
  bN: chessnut_bN,
  bP: chessnut_bP,
};

export const MERIDA_PIECE_URLS: Readonly<Record<string, string>> = {
  wK: merida_wK,
  wQ: merida_wQ,
  wR: merida_wR,
  wB: merida_wB,
  wN: merida_wN,
  wP: merida_wP,
  bK: merida_bK,
  bQ: merida_bQ,
  bR: merida_bR,
  bB: merida_bB,
  bN: merida_bN,
  bP: merida_bP,
};

export const PIECE_SET_URLS: Readonly<Record<PieceSetId, Readonly<Record<string, string>>>> = {
  chessnut: CHESSNUT_PIECE_URLS,
  merida: MERIDA_PIECE_URLS,
  cburnett: CBURNETT_PIECE_URLS,
};

export function getPieceImageUrl(pieceSet: PieceSetId, code: string): string {
  const map = PIECE_SET_URLS[pieceSet] ?? CHESSNUT_PIECE_URLS;
  return map[code] ?? publicAssetUrl(`pieces/${pieceSet}/${code}.svg`);
}
