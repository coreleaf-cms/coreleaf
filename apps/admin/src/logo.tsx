// CoreLeaf's logo and its symbol, the files of brand/ (the owner's of
// 2026-12-28, cleaned: paths only, no text, font, script or image). Each comes
// in a light and a dark file; `dark:` shows the one of the admin's theme, the
// system's or the one chosen. As images, they stay out of the initial chunk.
import { PRODUCT_NAME } from "@coreleaf/schema";
import logoDark from "../../../brand/logo-dark.svg";
import logoLight from "../../../brand/logo-light.svg";
import symbolDark from "../../../brand/symbol-dark.svg";
import symbolLight from "../../../brand/symbol-light.svg";

interface LogoProps {
  className?: string;
  /** Leaves the image unnamed when "CoreLeaf" is written next to it. */
  decorative?: boolean;
}

function Themed({
  light,
  dark,
  className = "",
  decorative = false,
}: LogoProps & { light: string; dark: string }) {
  const alt = decorative ? "" : PRODUCT_NAME;
  return (
    <>
      <img src={light} alt={alt} className={`block ${className} dark:hidden`} />
      <img src={dark} alt={alt} className={`${className} hidden dark:block`} />
    </>
  );
}

/** The whole logo: the symbol and the name, named "CoreLeaf". */
export function Logo(props: LogoProps) {
  return <Themed light={logoLight} dark={logoDark} {...props} />;
}

/** The symbol alone: named "CoreLeaf" unless the name is next to it. */
export function LogoMark(props: LogoProps) {
  return <Themed light={symbolLight} dark={symbolDark} {...props} />;
}
