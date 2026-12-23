import { Link } from "react-router";
import { Button, Container } from "../components/ui";
import { BrandMark } from "../components/layout/AppShell";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-border">
        <Container className="flex h-16 items-center">
          <Link to="/">
            <BrandMark />
          </Link>
        </Container>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center px-4 text-center">
        <p className="text-6xl font-extrabold text-primary">404</p>
        <h1 className="mt-3 text-xl font-bold text-foreground">Page not found</h1>
        <p className="mt-1 text-sm text-muted">The page you are looking for does not exist or has moved.</p>
        <Link to="/" className="mt-6">
          <Button variant="secondary">Back to home</Button>
        </Link>
      </main>
    </div>
  );
}
