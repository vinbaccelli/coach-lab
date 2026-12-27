import Link from 'next/link';

export default function AcademyNotFound() {
  return (
    <>
      <h1>Article not found</h1>
      <p>This page does not exist, or is not published yet.</p>
      <p><Link href="/academy">Browse the Academy</Link></p>
    </>
  );
}
