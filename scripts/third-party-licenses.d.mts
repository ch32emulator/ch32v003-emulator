// Types of third-party-licenses.mjs for the configurations of Vite and the tests.
import type { Plugin } from 'vite';

export const LICENSES_FILE: string;
export function packageFolder(id: string): string | null;
export function thirdPartyLicenses(more?: readonly string[]): Plugin;
export function licenseBlock(title: string, file: string): string;
export function mergeLicenses(files: readonly string[]): string;
