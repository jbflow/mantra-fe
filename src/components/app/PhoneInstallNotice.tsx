"use client";

import { useState, type FormEvent } from "react";
import { isValidHostAddress } from "@/domains/device/phone";

export const PHONE_HELP_URL = "https://github.com/jbflow/mantra/blob/main/docs/ABLETON_LIVE.md#find-your-computers-local-ip-address";

type Props = {
  address?: string;
  onConnect: (address: string) => void;
};

/** Asks a phone for the computer's local IP address, which the phone needs to reach Ableton Live. */
export default function PhoneInstallNotice({ address = "", onConnect }: Props) {
  const [value, setValue] = useState(address);
  const [invalid, setInvalid] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const candidate = value.trim();
    if (!isValidHostAddress(candidate)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onConnect(candidate);
  };

  return (
    <div className="app-notice phone-notice" role="status">
      <p>Mantra needs its Remote Script installed on the computer running Ableton Live.</p>
      <form className="phone-notice-form" onSubmit={submit} noValidate>
        <label htmlFor="phone-host">Enter that computer&apos;s local IP address</label>
        <div className="phone-notice-row">
          <input
            id="phone-host"
            inputMode="decimal"
            autoComplete="off"
            placeholder="192.168.1.20"
            value={value}
            aria-invalid={invalid}
            aria-describedby={invalid ? "phone-host-error" : undefined}
            onChange={(event) => {
              setValue(event.target.value);
              setInvalid(false);
            }}
          />
          <button className="button button-dark" type="submit">Connect</button>
        </div>
        {invalid && (
          <p id="phone-host-error" className="pairing-error" role="alert">
            Enter an IPv4 address such as 192.168.1.20.
          </p>
        )}
      </form>
      <a className="phone-notice-help" href={PHONE_HELP_URL} target="_blank" rel="noreferrer">
        How do I find my local device IP?
      </a>
    </div>
  );
}
