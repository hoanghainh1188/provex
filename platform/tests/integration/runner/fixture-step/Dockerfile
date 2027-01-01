# Fixture of the live test of step containers (#128, ADR-C05 D2). One image stands in for both the
# engine (it fills the state volume, then waits) and a step image. Never used outside the tests.
FROM docker.io/library/busybox:1.37.0@sha256:bdf57e528e45e4433820e045b29b4597825a1c9e38353532d90a01445013f82e
# Docker copies the owner of these folders into the run's empty volumes.
RUN mkdir -p /workspace /state /home/step /cache/deps \
  && echo from-image > /home/step/seed \
  && echo from-image > /cache/deps/seed \
  && chown -R 10001:10001 /workspace /state /home/step /cache
USER 10001:10001
CMD ["sh", "-c", "mkdir -p /state/work/.git /state/work/app /state/base/.git /state/cache/deps /state/change && echo work > /state/work/tree && echo base > /state/base/tree && echo secret-change > /state/change/patch && echo ready && exec sleep 3600"]
