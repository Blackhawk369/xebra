import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AddressField, cameraErrorMessage, stopCameraStream, supportsQrScan } from "./send-ui";

// The components are compiled here without the automatic JSX runtime, so they look for `React`.
vi.stubGlobal("React", React);

describe("QR scan helpers", () => {
  it("enables QR scan only when BarcodeDetector, getUserMedia, and coarse pointer exist", () => {
    const fakeDetector = class {
      detect = async () => [];
    };
    const coarse = { matchMedia: () => ({ matches: true }) as MediaQueryList };
    const fine = { matchMedia: () => ({ matches: false }) as MediaQueryList };
    const navWithCam = { mediaDevices: { getUserMedia: vi.fn() } };

    expect(supportsQrScan({ ...coarse, BarcodeDetector: fakeDetector }, navWithCam)).toBe(true);
    expect(supportsQrScan({ ...fine, BarcodeDetector: fakeDetector }, navWithCam)).toBe(false);
    expect(supportsQrScan(coarse, navWithCam)).toBe(false);
    expect(supportsQrScan({ ...coarse, BarcodeDetector: fakeDetector }, {})).toBe(false);
  });

  it("explains camera permission refusals in plain words", () => {
    const err = new Error("denied");
    err.name = "NotAllowedError";
    expect(cameraErrorMessage(err)).toContain("Camera access was blocked");
  });

  it("stops every camera track when the sheet closes", () => {
    const stopA = vi.fn();
    const stopB = vi.fn();
    stopCameraStream({ getTracks: () => [{ stop: stopA }, { stop: stopB }] });
    expect(stopA).toHaveBeenCalledOnce();
    expect(stopB).toHaveBeenCalledOnce();
  });
});

describe("the address field's label line", () => {
  it("has no empty wrapper when there is nothing to put in it", () => {
    const html = renderToStaticMarkup(
      createElement(AddressField, { id: "to", label: "Receiver", value: "", onChange: () => {} }),
    );
    expect(html).not.toContain("lab-aside");
  });
});
