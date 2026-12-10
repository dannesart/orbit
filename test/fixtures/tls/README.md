# Test-only TLS certificates

For `test/database-tls.test.ts` only: a stand-in PostgreSQL server presents these, to prove that Orbit's
database connections refuse untrusted certificates and wrong host names. They protect nothing and are
trusted by nothing outside that test.

- `test-ca.crt`: the root the tests trust. `untrusted-ca.crt`: one they don't. Both CA private keys were
  discarded after signing.
- `localhost.crt` (test CA, `localhost`), `wrong-host.crt` (test CA, `db.example.test`) and
  `untrusted-localhost.crt` (untrusted CA, `localhost`), with their keys, valid for 100 years.
