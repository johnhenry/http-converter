// Internal: add a header value, turning repeated names into an array.
// Appends in place so that many repeats of one name stay linear.
export const appendHeader = (headers, name, value) => {
  if (!headers[name]) {
    headers[name] = value;
  } else if (Array.isArray(headers[name])) {
    headers[name].push(value);
  } else {
    headers[name] = [headers[name], value];
  }
};
