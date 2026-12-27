/** Tells TypeScript that an imported `.sh` file is its text. */

declare module "*.sh" {
  const text: string;
  export default text;
}
