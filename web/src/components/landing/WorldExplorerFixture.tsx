import { useState } from 'react';
import { HeroSection, LocationsSection, PlacesSection, scrollTo } from './index';
import type { WorldPlace } from './index';

/** Exercise the original world components independently of the current homepage. */
export default function WorldExplorerFixture() {
  const [place, setPlace] = useState<WorldPlace>('cafe');
  function explore(next: WorldPlace) {
    setPlace(next);
    scrollTo('places');
  }
  return (
    <>
      <HeroSection onExplore={explore} />
      <LocationsSection onView={explore} />
      <PlacesSection place={place} onPlaceChange={setPlace} />
    </>
  );
}
