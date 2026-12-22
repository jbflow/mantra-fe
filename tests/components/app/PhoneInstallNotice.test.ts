import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PhoneInstallNotice from "@/components/app/PhoneInstallNotice";

describe("PhoneInstallNotice", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const input = () => container.querySelector<HTMLInputElement>("#phone-host")!;
  const form = () => container.querySelector<HTMLFormElement>("form")!;
  // React tracks controlled inputs, so a value must be set through the native setter for onChange to fire.
  const typeAddress = (value: string) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setValue.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  };

  it("passes a valid LAN address to onConnect", async () => {
    const onConnect = vi.fn();
    await act(async () => root.render(createElement(PhoneInstallNotice, { onConnect })));

    await act(async () => typeAddress(" 192.168.1.20 "));
    await act(async () => form().requestSubmit());

    expect(onConnect).toHaveBeenCalledWith("192.168.1.20");
    expect(container.querySelector("[role='alert']")).toBeNull();
  });

  it("shows an error and does not connect for an address that is not IPv4", async () => {
    const onConnect = vi.fn();
    await act(async () => root.render(createElement(PhoneInstallNotice, { onConnect })));

    await act(async () => typeAddress("0.0.0.0"));
    await act(async () => form().requestSubmit());

    expect(onConnect).not.toHaveBeenCalled();
    expect(container.querySelector("[role='alert']")?.textContent).toContain("IPv4 address");
    expect(input().getAttribute("aria-invalid")).toBe("true");
  });

  it("links to the local IP help section in the docs", async () => {
    await act(async () => root.render(createElement(PhoneInstallNotice, { onConnect: vi.fn() })));
    const link = container.querySelector<HTMLAnchorElement>("a.phone-notice-help")!;
    expect(link.textContent).toBe("How do I find my local device IP?");
    expect(link.href).toContain("#find-your-computers-local-ip-address");
  });
});
