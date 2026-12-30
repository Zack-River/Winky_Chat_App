/** The encryption library wants long names. These turn our numbers into them and back. */
export const userName = (id: number): string => `@${id}:winky`;
export const deviceName = (id: number): string => `D${id}`;

const number = (pattern: RegExp) => (text: string) => Number(pattern.exec(text)?.[1] ?? 0);
export const userNumber = number(/^@(\d{1,9}):winky$/);
export const deviceNumber = number(/^D(\d{1,9})$/);
export const chatNumber = number(/^!(\d{1,9}):winky$/);
