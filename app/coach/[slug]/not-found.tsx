import CoachPublicProfile from '@/components/coach/CoachPublicProfile';

/** An address no coach has: the same page as before ("has not set up their profile yet"), now answered as a 404 so search engines do not list it. */
export default function CoachNotFound() {
  return <CoachPublicProfile slug="" dbProfile={null} />;
}
