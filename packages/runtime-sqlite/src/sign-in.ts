// Checks OpenID Connect ID tokens. The runtime is the relying party.
import { createLocalJWKSet, createRemoteJWKSet, type JSONWebKeySet, type JWTVerifyGetKey, decodeJwt, jwtVerify } from "jose";

export interface Issuer {
  issuer: string;
  /** This runtime's client ID at the provider. */
  audience: string;
  /** The provider's keys, or where to fetch them. */
  jwks: JSONWebKeySet | URL;
}

export class SignIn {
  #issuers = new Map<string, { audience: string; keys: JWTVerifyGetKey }>();

  constructor(issuers: Issuer[]) {
    for (const { issuer, audience, jwks } of issuers) {
      this.#issuers.set(issuer, { audience, keys: jwks instanceof URL ? createRemoteJWKSet(jwks) : createLocalJWKSet(jwks) });
    }
  }

  /** Returns who the token is about. Throws if anything about it is wrong. */
  async check(token: string, userInfoName?: string): Promise<{ issuer: string; subject: string; name: string }> {
    const issuer = decodeJwt(token).iss ?? "";
    const trusted = this.#issuers.get(issuer);
    if (!trusted) throw new Error("The token is from an unknown issuer");
    const { payload } = await jwtVerify(token, trusted.keys, {
      issuer,
      audience: trusted.audience,
      algorithms: ["RS256", "PS256", "ES256", "EdDSA"],
      requiredClaims: ["sub", "exp", "iat"],
      clockTolerance: 60,
    });
    if (typeof payload.sub !== "string" || !payload.sub) throw new Error("The token has no subject");
    const claim = payload["name"] ?? userInfoName;
    const name = typeof claim === "string" ? claim.trim().slice(0, 200) : "";
    // Some providers put the email address in the name.
    const usable = name && name !== payload["email"];
    return { issuer, subject: payload.sub, name: usable ? name : "Unnamed person" };
  }
}
