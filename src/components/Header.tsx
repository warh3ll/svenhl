import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import MaterialIcon from "@/components/ui/material-icon";
import { useSpoiler } from "@/contexts/SpoilerContext";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useEffect, useState } from "react";
import svenhlLogo from "@/assets/svenhl-logo.svg";
import { englishPath, localizePath, useI18n } from "@/i18n";
import { useRecordUpdates } from "@/hooks/useRecordUpdates";
import UpdateBadge from "@/components/UpdateBadge";
import { useStoredSignIn } from "@/lib/fantasySignIn";

// The first page a visitor lands on keeps the browser's normal focus. After that, every
// in-app navigation moves focus to the new page's heading so screen readers announce it.
let isFirstPage = true;
const focusPageHeading = () => {
  const main = document.getElementById("main");
  const target = main?.querySelector<HTMLElement>("h1") ?? main;
  if (!target) return;
  if (target !== main) target.tabIndex = -1;
  target.focus();
};
const Header = () => {
  const location = useLocation();
  const {
    spoilerMode,
    toggleSpoilerMode
  } = useSpoiler();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { lang, t, path } = useI18n();
  // A dot on the Records tab (and the mobile menu button) when a record list changed since the last visit there
  const { navHasUpdate, markNavSeen } = useRecordUpdates();
  // The account button: "Your team" when signed in to SVENHL Fantasy, otherwise "Sign in"
  const signedIn = useStoredSignIn();
  // The same page in the other language
  const otherLang = lang === "en" ? "sv" : "en";
  const otherLangPath = localizePath(englishPath(location.pathname), otherLang);
  useEffect(() => {
    if (isFirstPage) {
      isFirstPage = false;
      return;
    }
    focusPageHeading();
  }, [location.pathname]);
  const navItems: {
    href: string;
    label: string;
    updated?: boolean;
    onClick?: () => void;
    // Also the current tab on the pages under it
    section?: boolean;
  }[] = [{
    href: path("/"),
    label: t("nav.gameFeed")
  }, {
    href: path("/statistics"),
    label: t("nav.statistics")
  }, {
    href: path("/records"),
    label: t("nav.records"),
    updated: navHasUpdate,
    onClick: markNavSeen
  }, {
    href: path("/teams"),
    label: t("nav.teams")
  }, {
    href: path("/fantasy"),
    label: t("nav.fantasy"),
    section: true
  }];
  const isCurrent = (item: (typeof navItems)[number]) => location.pathname === item.href || Boolean(item.section && location.pathname.startsWith(`${item.href}/`));
  const accountLabel = signedIn ? t("nav.yourTeam") : t("nav.signIn");
  const NavLinks = ({
    mobile = false,
    onNavigate
  }: {
    mobile?: boolean;
    onNavigate?: () => void;
  }) => <>
      {/* Tabs share the plain button shape: the current page is goal blue, the others get the grey fill only on hover */}
      {navItems.map(item => <Button key={item.href} size="sm" asChild className={cn("px-4", mobile && "w-full justify-start", isCurrent(item) ? "bg-[hsl(var(--goal))] text-[hsl(var(--goal-foreground))] hover:bg-[hsl(var(--goal))]" : "bg-transparent text-muted-foreground hover:bg-button hover:text-foreground")}>
          <Link to={item.href} onClick={() => {
          item.onClick?.();
          onNavigate?.();
        }} aria-current={location.pathname === item.href ? "page" : isCurrent(item) ? "true" : undefined}>
            {item.label}
            {item.updated && <UpdateBadge label={t("records.updates.nav")} className="-mr-1" />}
          </Link>
        </Button>)}
    </>;
  const ActionButtons = ({
    mobile = false
  }: {
    mobile?: boolean;
  }) => <div className={cn("flex items-center gap-2", mobile && "flex-col w-full")}>
      <Button size="sm" onClick={toggleSpoilerMode} className={cn(mobile && "w-full justify-start")}>
        {spoilerMode ? <>
            <MaterialIcon name="visibility_off" size="sm" />
            {t("spoiler.show")}
          </> : <>
            <MaterialIcon name="visibility" size="sm" />
            {t("spoiler.hide")}
          </>}
      </Button>
      {/* Icon only on narrower desktops, where the tabs need the room */}
      <Button size="sm" asChild className={cn(mobile ? "w-full justify-start" : "px-2.5 xl:px-3")}>
        <Link to={path("/fantasy")} aria-label={mobile ? undefined : accountLabel} title={mobile ? undefined : accountLabel}>
          <MaterialIcon name={signedIn ? "account_circle" : "login"} size="sm" />
          <span className={cn(!mobile && "hidden xl:inline")}>{accountLabel}</span>
        </Link>
      </Button>
      <Button size="sm" asChild className={cn(mobile && "w-full justify-start")}>
        <Link to={otherLangPath} lang={otherLang} hrefLang={otherLang} aria-label={t("language.switchLabel")}>
          <MaterialIcon name="language" size="sm" />
          {t("language.switch")}
        </Link>
      </Button>
    </div>;
  return <header className="sticky top-0 z-50 w-full border-b border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/60">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2">
        {t("nav.skipToContent")}
      </a>
      <div className="container h-16 flex items-center justify-between">
        <Link to={path("/")} className="flex items-center gap-3">
          <img src={svenhlLogo} alt="" width={40} height={40} className="h-10 w-10 aspect-square" />
          <div className="flex flex-col">
            <span className="text-lg font-bold text-foreground">SVENHL</span>
            <span className="text-xs text-muted-foreground hidden sm:block lg:hidden xl:block">{t("site.tagline")}</span>
          </div>
        </Link>

        {/* Desktop Navigation: from 1024px, where the five tabs and the buttons fit */}
        <div className="hidden lg:flex items-center gap-4">
          <nav className="flex items-center gap-1">
            <NavLinks />
          </nav>
          <ActionButtons />
        </div>

        {/* Mobile Menu */}
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <SheetTrigger asChild className="lg:hidden">
            <Button size="icon" className="relative">
              <MaterialIcon name="menu" size="md" />
              <span className="sr-only">{t("nav.openMenu")}</span>
              {navHasUpdate && <UpdateBadge label={t("records.updates.menu")} className="absolute right-1.5 top-1.5" />}
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-[280px]">
            <SheetHeader>
              <SheetTitle className="text-left">{t("nav.menu")}</SheetTitle>
            </SheetHeader>
            <div className="flex flex-col gap-6 mt-6">
              <nav className="flex flex-col gap-2">
                <NavLinks mobile onNavigate={() => setMobileMenuOpen(false)} />
              </nav>
              <div className="border-t border-border pt-4">
                <ActionButtons mobile />
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>;
};
export default Header;