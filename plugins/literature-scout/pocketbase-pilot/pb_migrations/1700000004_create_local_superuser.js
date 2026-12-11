migrate((app) => {
  const input = JSON.parse(toString($os.readFile("/dev/stdin")));
  if (app.countRecords("_superusers") !== 0) {
    throw new Error("pilot_superuser_already_exists");
  }
  if (
    !input ||
    typeof input.email !== "string" ||
    !input.email.trim() ||
    typeof input.password !== "string" ||
    input.password.length < 32
  ) {
    throw new Error("pilot_superuser_credentials_invalid");
  }

  const record = new Record(app.findCollectionByNameOrId("_superusers"));
  record.set("email", input.email.trim());
  record.set("password", input.password);
  app.save(record);
});
