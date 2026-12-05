factory.yaml is read from the repo's working tree, then HEAD, then defaults; the editor writes the file and commits only on "Save and commit".

Reason: the file is "reviewed like code" (SPEC §7), so Factory never commits it silently. Reading the working tree means an edit takes effect for new tasks immediately, even before it is committed. A review caches the config when it is first built (in memory, per review), so a config change does not reclassify an already open review until the server restarts. Known weakness, not fixed.
