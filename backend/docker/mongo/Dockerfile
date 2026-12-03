# "juthoor/mongo": the pinned mongo image minus the helper binaries this stack never runs, because they carry the
# image's only HIGH/CRITICAL findings (plan section 5.5): gosu (Go stdlib, only used when the container starts as
# root; compose starts it as uid 999), the mongo-tools (mongodump, mongorestore, ...: no backups run here) and
# /opt/js-yaml (only used by the entrypoint to read a --config file; compose passes flags instead). mongod and mongosh are untouched.
FROM mongo@sha256:a387ca714af4a646dc05ae2006998315875726f93be45fe83be5f7076b636afa
USER root
RUN rm -f /usr/local/bin/gosu /usr/bin/bsondump /usr/bin/mongodump /usr/bin/mongoexport /usr/bin/mongofiles \
          /usr/bin/mongoimport /usr/bin/mongorestore /usr/bin/mongostat /usr/bin/mongotop \
 && rm -rf /opt/js-yaml
USER 999:999
