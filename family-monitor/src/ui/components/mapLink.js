import { googleMapsUrl } from "../../domain/location.js";

export function createCoordinateLink(lat, lng, text) {
  const link = createExternalMapLink(lat, lng, text);
  link.setAttribute("aria-label", `Open in Google Maps: ${text}`);
  return link;
}

export function createGoogleMapsLink(lat, lng) {
  return createExternalMapLink(lat, lng, "Open in Google Maps");
}

function createExternalMapLink(lat, lng, text) {
  const link = document.createElement("a");
  link.className = "map-link";
  link.href = googleMapsUrl(lat, lng);
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = text;
  return link;
}
