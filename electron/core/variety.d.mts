import type {MediaItem, ScanRoot} from '../../src/types';
export function rootType(path: string): NonNullable<ScanRoot['mediaType']>;
export function displaySeason(item: MediaItem): number;
export function categoryOf(item: MediaItem): string;
export function broadcastLabel(item: MediaItem): string;
export const categories: string[];
