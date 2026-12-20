export function emailLink(value:string):string|null {
 return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) && !/[?&#%]/.test(value) ? `mailto:${value}` : null;
}
export function phoneLink(value:string):string|null {
 return /^\+?[0-9 ()-]{3,30}$/.test(value) ? `tel:${value.replace(/[ ()-]/g,'')}` : null;
}
