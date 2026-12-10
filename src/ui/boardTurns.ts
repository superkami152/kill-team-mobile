/**
 * The board's current quarter turn, for things drawn inside the world group that must read
 * the right way up (dice, captions, damage numbers). `Board` provides it.
 */
import { createContext } from 'preact';
import type { Turns } from './boardView.ts';

export const BoardTurns = createContext<Turns>(0);
